-- soopgil host half: 명령을 실행한 pane 이 사는 기계에서 soopgil CLI 를 돌리고 URL 만 돌려준다.
-- repo 와 soopgil 서버는 pane 이 있는 기계에 있다 — window half 는 다른 기계(remote host 를 붙인 창)이거나
-- 프로세스를 띄울 수 없는 곳(iOS)일 수 있다. 받은 URL 은 window half 가 그 host 의 browser block 으로 연다.

local function last_line(s: string): string
	local last = ""
	for line in string.gmatch(s, "[^\n]+") do
		last = line
	end
	return last
end

type RunRequest = {
	op: "run",
	dir: string,
	args: { string },
	target: string?,
	no_open: boolean,
}

local function run(req: RunRequest, ev)
	-- worktree 를 지운 뒤 남은 shell 처럼 cwd 가 사라졌을 수 있다
	if not tern.fs.exists(req.dir) then
		ev:reply({ error = "디렉터리가 없음: " .. req.dir })
		return
	end
	local argv = { "soopgil" }
	for _, a in req.args do
		table.insert(argv, a)
	end
	if req.target then
		table.insert(argv, "--target")
		table.insert(argv, req.target)
	end
	if req.no_open then
		table.insert(argv, "--no-open")
	end
	local ok, err = pcall(tern.process.run, argv, { cwd = req.dir, timeout_ms = 15000 }, function(r)
		local url = string.match(r.stdout, "(https?://%S+)")
		if r.status ~= 0 or url == nil then
			ev:reply({ error = last_line(r.stderr .. r.stdout) })
		else
			ev:reply({ url = url })
		end
	end)
	-- soopgil 이 PATH 에 없으면 띄우는 단계에서 실패한다 — 어느 host 의 문제인지 window 가 알리도록 사유를 돌려준다
	if not ok then
		ev:reply({ error = tostring(err) })
	end
end

tern.on("message", function(ev)
	local data = ev.data
	if type(data) == "table" and data.op == "run" then
		run(data :: RunRequest, ev)
		return nil
	end
	return { error = "soopgil host: 모르는 요청" }
end)
