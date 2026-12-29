import { createSignal } from "solid-js"

// 로드 실패한 URL 은 재요청하지 않기 위해 모듈 수준에서 기억한다.
// Set 은 반응형이 아니라서, 실패할 때마다 version 을 올려 같은 URL 을 그리는 avatar 가 모두 이니셜로 바뀌게 한다
const failedUrls = new Set<string>()
const [failedVersion, setFailedVersion] = createSignal(0)
const usable = (url: string | undefined): url is string =>
  failedVersion() >= 0 && url !== undefined && !failedUrls.has(url)

// 이름 → lane 인덱스 (0–7) 해시 — 한글 포함 임의 문자열에서 결정론적으로 고른다
function nameToLaneIndex(name: string): number {
  let h = 0
  for (let i = 0; i < name.length; i++) {
    h = (Math.imul(31, h) + name.charCodeAt(i)) | 0
  }
  return Math.abs(h) % 8
}

// 이름 첫 글자 — 한글이면 첫 음절 그대로 1자
function initial(name: string): string {
  return [...name.trim()][0] ?? "?"
}

export interface AvatarProps {
  url?: string
  name: string
  size: number
  ring?: string
}

export function Avatar(props: AvatarProps) {
  const bg = `var(--lane-${nameToLaneIndex(props.name)})`
  const px = `${props.size}px`
  const fz = `${Math.round(props.size * 0.45)}px`

  return (
    <span
      style={{
        width: px,
        height: px,
        "border-radius": "50%",
        display: "inline-flex",
        "align-items": "center",
        "justify-content": "center",
        "font-size": fz,
        "font-weight": "600",
        "line-height": "1",
        "flex-shrink": "0",
        ...(props.ring ? { outline: `2px solid ${props.ring}`, "outline-offset": "1px" } : {}),
      }}
    >
      {usable(props.url) ? (
        <img
          src={props.url}
          alt={props.name}
          width={props.size}
          height={props.size}
          style={{
            width: px,
            height: px,
            "border-radius": "50%",
            display: "block",
            "object-fit": "cover",
          }}
          onError={() => {
            if (props.url === undefined) return
            failedUrls.add(props.url)
            setFailedVersion((v) => v + 1)
          }}
        />
      ) : (
        <span
          style={{
            width: px,
            height: px,
            "border-radius": "50%",
            background: bg,
            display: "inline-flex",
            "align-items": "center",
            "justify-content": "center",
            "font-size": fz,
            "font-weight": "600",
            color: "var(--bg, #fff)",
            "user-select": "none",
          }}
        >
          {initial(props.name)}
        </span>
      )}
    </span>
  )
}
