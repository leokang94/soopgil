-- soopgil window half: palette command·keymap 으로 soopgil 을 Tern browser block 에 연다.
-- soopgil 서버는 사용자당 하나라 CLI(`soopgil --no-open`)가 URL 만 찍고 끝난다. CLI 는 pane 이 있는 기계의 host half 가
-- 돌리고(host.luau), 여기서는 그 URL 을 어디에 열지만 정한다 — remote host 의 pane, 프로세스를 못 띄우는 iOS 창도 같은 길이다.

local MODE_KEY = "open_mode"

type Mode = "tab" | "pane" | "browser"

local MODES: { Mode } = { "tab", "pane", "browser" }
local MODE_LABEL: { [string]: string } = {
	tab = "New tab",
	pane = "New pane (beside)",
	browser = "Default browser",
}

-- 기본은 새 탭이다. kv 에 남은 값만 따르고, 모르는 값은 기본으로 돌린다.
local function current_mode(): Mode
	local m = tern.kv.get(MODE_KEY)
	return if m == "pane" or m == "browser" then m else "tab"
end

local function last_line(s: string): string
	local last = ""
	for line in string.gmatch(s, "[^\n]+") do
		last = line
	end
	return last
end

-- ── soopgil URL ─────────────────────────────────────────────────────

local function decode(s: string): string
	s = string.gsub(s, "+", " ")
	return (string.gsub(s, "%%(%x%x)", function(h)
		return string.char(tonumber(h, 16) :: number)
	end))
end

local function query(u: string): { [string]: string }
	local q = {}
	local s = string.match(u, "%?([^#]*)") or ""
	for k, v in string.gmatch(s, "([^&=]+)=([^&]*)") do
		q[decode(k)] = decode(v)
	end
	return q
end

-- soopgil 은 127.0.0.1 에만 붙고 URL 에 root 와 토큰(t=)이 있다. 토큰은 서버마다 새로 만들어진다.
local function soopgil_query(u: string?): { [string]: string }?
	if u == nil or not string.match(u, "^http://127%.0%.0%.1:%d+/") then
		return nil
	end
	local q = query(u)
	return if q.root then q else nil
end

local function port_of(u: string): string?
	return string.match(u, "^http://[^/:]+:(%d+)")
end

-- 같은 repo 의 같은 화면(graph / show rev / diff range / status)이면 같은 block 으로 본다.
local function same_page(a: { [string]: string }, b: { [string]: string }): boolean
	return a.root == b.root and a.view == b.view and a.rev == b.rev and a.range == b.range
end

-- page 에 남은 테마 override 가 지금 Tern 모양과 다르면 그 block 은 다시 쓰지 않는다 — focus 만 하면 이전 모양이 남는다.
-- 사용자가 page 에서 직접 바꾸면 soopgil 이 override 를 지우므로(nil) 그 선택은 존중한다
local function same_theme(have: { [string]: string }, want: { [string]: string }): boolean
	return (have.appearance == nil or have.appearance == want.appearance)
		and (have.theme == nil or have.theme == want.theme)
end

-- URL 의 view 를 CLI 인자로 되돌린다 — 이미 열린 page 를 다른 곳에서 다시 열 때 쓴다.
local function view_args(q: { [string]: string }): { string }
	if q.view == "show" and q.rev then
		return { "show", q.rev }
	elseif q.view == "diff" and q.range then
		return { "diff", q.range }
	elseif q.view == "status" then
		return { "status" }
	end
	return {}
end

-- ── 대상 pane ───────────────────────────────────────────────────────

local function pane_id(n: number): string
	return string.format("%.0f", n)
end

-- review 대상: 명령을 실행한 pane 이 coding agent 면 그것, 아니면 같은 tab 의 첫 agent.
-- soopgil 의 tern review plugin 과 같은 기준(model 또는 omp_session_file 이 있는 agent)이고 id 도 같은 `tern:<pane>` 이다.
local function agent_target(cx, focus: number): string?
	local tab = cx.session:tab_of(focus)
	local found: string? = nil
	for _, a in cx.agents:list() do
		if a.model ~= nil or a.omp_session_file ~= nil then
			if a.pane == focus then
				return "tern:" .. pane_id(a.pane)
			end
			if found == nil and tab ~= nil and cx.session:tab_of(a.pane) == tab then
				found = "tern:" .. pane_id(a.pane)
			end
		end
	end
	return found
end

-- ── 열기 ────────────────────────────────────────────────────────────

-- browser block 은 Tern 이 아니라 OS 의 light/dark 를 따른다 — Tern 을 Dark·Light 로 고정해 두면 soopgil 이 어긋난다.
-- Tern 의 지금 모양을 URL 에 실어 soopgil 이 그 page 에서만 config 대신 쓰게 한다. System 이면 OS 를 따르는 그대로 둔다
local function with_tern_theme(cx, url: string): string
	local mode = string.lower(tostring(cx.settings:get("theme") or ""))
	if mode ~= "dark" and mode ~= "light" then
		return url
	end
	local id = string.lower(tostring(cx.settings:get(if mode == "dark" then "theme_dark" else "theme_light") or ""))
	local params = "&appearance=" .. mode
	-- soopgil 에 같은 팔레트가 있는 Tern 테마만 맞춘다 — 나머지는 soopgil 설정의 팔레트를 쓴다
	if string.find(id, "dracula", 1, true) then
		params ..= "&theme=dracula"
	elseif string.find(id, "contrast", 1, true) then
		params ..= "&theme=contrast"
	end
	return url .. params
end

-- 스크립트로 연 block 은 "driven" 으로 남고 agent 용 website data store 를 쓴다.
-- profile = null(공용 store) 로 열고 release 해서 사용자가 연 browser block 과 똑같이 만든다.
local function open_block(cx, owner: number, url: string, mode: Mode)
	cx.browser
		:call({ op = "open", owner = owner, url = url, how = "beside", profile = tern.json.null })
		:next(function(res, err, cx1)
			if cx1 == nil then
				return
			end
			local block = res and res.ok and res.ok.block
			if block == nil then
				local why = if res and res.error then res.error.message else tostring(err)
				cx1:toast("error", "soopgil: browser block 을 열지 못함", why)
				return
			end
			-- release 가 실패하면 block 이 스크립트 제어(driven) 상태로 남는다 — 조용히 넘기지 않는다
			cx1.browser:call({ op = "release", block = block }):next(function(rel, rerr, cx2)
				if cx2 and (rel == nil or rel.error) then
					local why = if rel and rel.error then rel.error.message else tostring(rerr)
					cx2:toast("warning", "soopgil: browser block 을 사용자에게 넘기지 못함", why)
				end
			end)
			-- browser op 에는 새 tab 배치가 없다 — 옆에 연 뒤 새 tab 으로 옮긴다.
			if mode == "tab" then
				cx1.layout:move_to_new_tab(block)
			end
		end)
end

type Request = {
	dir: string,
	args: { string },
	target: string?,
	owner: number,
	-- 명령을 실행한 pane 의 host. soopgil 은 그 기계에서 돌고, browser block 도 그 host 로 열어야 127.0.0.1 이 그 서버다
	host: number,
	host_name: string,
	is_local: boolean,
}

local function run_soopgil(cx, req: Request, no_open: boolean, cb: (url: string, cx: any) -> ())
	cx.hosts
		:send(req.host, { op = "run", dir = req.dir, args = req.args, target = req.target, no_open = no_open })
		:next(function(answer, err, cx1)
			if cx1 == nil then
				return
			end
			-- host half 가 없으면(그 host 에 이 plugin 이 설치되지 않았거나 Tern 이 오래됐다) send 자체가 실패한다
			if err ~= nil then
				cx1:toast(
					"error",
					"soopgil: " .. req.host_name .. " 에서 실행하지 못함",
					err .. " — 그 host 에 soopgil 과 soopgil Tern plugin 이 설치돼 있어야 한다"
				)
				return
			end
			if answer.url == nil then
				cx1:toast("error", "soopgil 실패", answer.error or "URL 이 없음")
				return
			end
			cb(answer.url, cx1)
		end)
end

local function open_request(cx, req: Request, mode: Mode)
	-- 기본 브라우저는 soopgil 의 config "open" 명령을 그대로 따른다(Tern link 설정을 거치지 않는다).
	-- remote host 의 soopgil 은 그 기계의 127.0.0.1 에만 붙어 이 기계의 브라우저로는 닿지 않는다 — browser block 으로 연다
	if mode == "browser" then
		if req.is_local then
			run_soopgil(cx, req, false, function() end)
			return
		end
		cx:toast("info", "soopgil: remote host 는 browser block 으로 엽니다", "기본 브라우저는 " .. req.host_name .. " 의 127.0.0.1 에 닿지 않는다")
		mode = "tab"
	end
	run_soopgil(cx, req, true, function(plain, cx0)
		local url = with_tern_theme(cx0, plain)
		local want = soopgil_query(url) :: { [string]: string }
		cx0.browser:call({ op = "blocks" }):next(function(res, _err, cx1)
			if cx1 == nil then
				return
			end
			local stale = false
			for _, b in (res and res.ok and res.ok.blocks) or {} do
				local have = soopgil_query(b.url)
				-- review target 이 다르면 다른 page 로 본다 — 기존 page 의 선택을 바꾸려면 다시 실어야 하고, 그러면 미전송 review 가 사라진다
				if have and same_page(have, want) and have.target == want.target then
					-- 토큰까지 같아야 같은 서버다 — 다시 뜬 서버가 같은 port 를 받을 수 있다
					if port_of(b.url) == port_of(url) and have.t == want.t and same_theme(have, want) then
						cx1.layout:focus(b.block)
						return
					end
					-- 서버나 테마가 바뀐 page 에도 미전송 review 가 남아 있을 수 있다 — 덮어쓰지 않는다
					stale = true
				end
			end
			open_block(cx1, req.owner, url, mode)
			if stale then
				cx1:toast("info", "soopgil 서버나 Tern 테마가 바뀌어 새 block 으로 열었습니다", "이전 block 은 남겨 두었습니다 — 미전송 review 를 옮긴 뒤 닫으세요")
			end
		end)
	end)
end

-- 명령을 실행한 자리에서 repo 디렉터리를 정한다. soopgil block 위라면 그 page 의 repo 를 그대로 쓴다.
-- 콜백으로 넘기는 이유: browser block 의 URL 은 browser op 로만 읽을 수 있다.
-- 디렉터리가 있는지는 그 기계의 host half 가 본다 — remote pane 의 cwd 는 이 기계의 경로가 아니다.
local function with_request(cx, args: { string }, cb: (req: Request, cx: any) -> ())
	local focus = cx.session:focused()
	if focus == nil then
		cx:toast("warning", "soopgil: 포커스된 pane 이 없음")
		return
	end
	local host = cx.hosts:current()
	local target = agent_target(cx, focus)
	local pane = cx.session:pane(focus)
	cx.browser:call({ op = "blocks" }):next(function(res, _err, cx1)
		if cx1 == nil then
			return
		end
		local dir: string? = nil
		for _, b in (res and res.ok and res.ok.blocks) or {} do
			if b.block == focus then
				local q = soopgil_query(b.url)
				if q then
					-- soopgil block 위에서는 그 page 의 repo·review target 을 그대로 쓴다. block 이 있는 tab 에는 agent 가
					-- 없어 target 을 다시 고르면 비어 버리고, 같은 page 를 두고 새 block 을 연다
					dir = q.root
					target = q.target
				end
			end
		end
		if dir == nil and pane and pane.cwd ~= "" then
			dir = pane.cwd
		end
		if dir == nil then
			cx1:toast("warning", "soopgil: repo 디렉터리를 알 수 없음", "git repo 안의 pane 에서 실행하세요")
			return
		end
		cb({
			dir = dir,
			args = args,
			target = target,
			owner = focus,
			host = host.id,
			host_name = host.name,
			is_local = host.kind == "local",
		}, cx1)
	end)
end

local function open_view(cx, args: { string }, mode: Mode?)
	with_request(cx, args, function(req, cx1)
		open_request(cx1, req, mode or current_mode())
	end)
end

-- ── commands ────────────────────────────────────────────────────────

local GROUP = "soopgil"

tern.command({
	id = "graph",
	title = "soopgil: Open git graph",
	description = "포커스된 pane 의 repo graph 를 연다. 같은 repo 의 soopgil block 이 있으면 그쪽으로 간다",
	icon = "branch",
	group = GROUP,
	keys = { "cmd+ctrl+g" },
	run = function(cx)
		open_view(cx, {})
	end,
})

tern.command({
	id = "status",
	title = "soopgil: Working tree changes",
	description = "soopgil status — 커밋하지 않은 변경",
	icon = "branch",
	group = GROUP,
	keys = { "cmd+ctrl+s" },
	run = function(cx)
		open_view(cx, { "status" })
	end,
})

tern.command({
	id = "show",
	title = "soopgil: Show commit…",
	description = "soopgil show <rev>",
	icon = "branch",
	group = GROUP,
	run = function(cx)
		cx:prompt({ value = "HEAD", placeholder = "rev (HEAD, sha, tag…)", icon = "branch" })
			:next(function(rev, _err, cx1)
				if cx1 == nil or rev == nil or rev == "" then
					return
				end
				open_view(cx1, { "show", rev })
			end)
	end,
})

tern.command({
	id = "diff",
	title = "soopgil: Diff range…",
	description = "soopgil diff <a>..<b> — 비우면 main...HEAD(이 브랜치의 변경)",
	icon = "branch",
	group = GROUP,
	run = function(cx)
		cx:prompt({ placeholder = "a..b 또는 a...b — 비우면 main...HEAD", icon = "branch" })
			:next(function(range, _err, cx1)
				if cx1 == nil or range == nil then
					return
				end
				open_view(cx1, if range == "" then { "diff" } else { "diff", range })
			end)
	end,
})

local function mode_items(): { any }
	local cur = current_mode()
	local items = {}
	for _, m in MODES do
		table.insert(items, { label = MODE_LABEL[m], mode = m, current = m == cur })
	end
	return items
end

tern.command({
	id = "open_in",
	title = "soopgil: Open git graph in…",
	description = "이번 한 번만 열 위치를 골라 graph 를 연다",
	icon = "branch",
	group = GROUP,
	run = function(cx)
		cx:pick({ items = mode_items(), placeholder = "Open soopgil in" }):next(function(item, _err, cx1)
			if cx1 == nil or item == nil then
				return
			end
			open_view(cx1, {}, item.mode)
		end)
	end,
})

tern.command({
	id = "open_mode",
	title = "soopgil: Default open location…",
	description = "soopgil command 가 기본으로 열릴 위치: 새 tab, 옆 pane, 기본 브라우저",
	icon = "settings",
	group = GROUP,
	run = function(cx)
		cx:pick({ items = mode_items(), placeholder = "Default open location" })
			:next(function(item, _err, cx1)
				if cx1 == nil or item == nil then
					return
				end
				tern.kv.set(MODE_KEY, item.mode)
				cx1:toast("success", "soopgil: 기본 열기 위치", item.label)
			end)
	end,
})

tern.command({
	id = "pop_out",
	title = "soopgil: Open this page in default browser",
	description = "포커스된 soopgil browser block 의 page 를 기본 브라우저로 연다",
	icon = "external",
	group = GROUP,
	run = function(cx)
		local focus = cx.session:focused()
		local host = cx.hosts:current()
		-- remote host 의 soopgil 은 그 기계의 127.0.0.1 에만 붙어 이 기계의 기본 브라우저로는 열 수 없다
		if host.kind ~= "local" then
			cx:toast("warning", "soopgil: remote host 의 page 는 기본 브라우저로 열 수 없음", host.name .. " 의 127.0.0.1 은 이 기계에서 닿지 않는다")
			return
		end
		cx.browser:call({ op = "blocks" }):next(function(res, _err, cx1)
			if cx1 == nil then
				return
			end
			for _, b in (res and res.ok and res.ok.blocks) or {} do
				local q = soopgil_query(b.url)
				if b.block == focus and q then
					-- 토큰은 Tern 쪽 쿠키에만 있다 — CLI 로 새 URL(토큰 포함)을 받아 연다.
					open_request(cx1, {
						dir = q.root,
						args = view_args(q),
						target = q.target,
						owner = focus,
						host = host.id,
						host_name = host.name,
						is_local = host.kind == "local",
					}, "browser")
					return
				end
			end
			cx1:toast("warning", "soopgil: 포커스된 block 이 soopgil page 가 아님")
		end)
	end,
})
