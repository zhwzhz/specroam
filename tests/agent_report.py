"""Create a self-contained index next to the local acceptance evidence."""
from html import escape


def render(root, rows):
    cards = []
    for row in rows:
        key = row["runId"]
        result = row["verdict"]
        replay = row.get("strictRunId")
        files = [(key + "/agent.json", "决策摘要"), (key + "/result.json", "事件流")]
        if replay:
            files.extend([(key + "/regression.yaml", "回归 YAML"),
                          (key + "/agent-replay.png", "回放截图"),
                          (replay + "/result.json", "独立执行记录")])
        else:
            files.append((key + "/issue.md", "诊断报告"))
        shots = sorted((root / key).glob("agent-[0-9]*.png"),
                       key=lambda p: int(p.stem.split("-")[-1]))
        images = "".join(f'<a href="{key}/{p.name}"><img loading="lazy" alt="观察 {i}" '
                         f'src="{key}/{p.name}"></a>' for i, p in enumerate(shots, 1))
        links = "".join(f'<a href="{url}">{title}</a>' for url, title in files)
        steps = " → ".join(a["op"] + " " + a["target"] for a in row["path"]) or "未派发动作"
        model = "Qwen3-VL-2B" if row["planner"] == "qwen" else "规则策略"
        actual = row.get("actual", "未到达断言")
        cards.append(f"""<article><div><strong>{row['platform'].upper()}</strong> · {model}
         · {escape(row['profile'])} <b class="{result}">{result} / {escape(row['code'])}</b></div>
         <h2>{escape(row['goal'])}</h2>
         <p>模型调用 {row['modelCalls']} 次　独立状态 {row['distinctStates']} 个　实测 {escape(actual)}</p>
         <code>{escape(steps)}</code><p>{escape(row['diagnosis'])}</p>
         <section>{images}</section><nav>{links}</nav></article>""")
    positive = sum("strictRunId" in row for row in rows)
    html = f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>SpecRoam · 自主探索验收</title>
    <style>
    *{{box-sizing:border-box}}body{{background:#f5f7f9;color:#19333c;font:15px/1.65 system-ui,sans-serif;
    margin:auto;padding:30px 16px;max-width:1080px}}article{{background:white;padding:24px;border-radius:18px;
    border:1px solid #dfe9e8;margin:18px 0}}h2{{font-size:19px}}b{{color:#a95217;display:inline-block;
    margin-left:12px}}.PASS,a,strong{{color:#046d60}}.FAIL{{color:#a23737}}p{{color:#475c69}}
    nav,section{{display:flex;gap:16px;flex-wrap:wrap}}section{{gap:8px;margin-bottom:18px}}
    img{{height:115px;max-width:100%;object-fit:contain;border:1px solid #dce3e8;border-radius:6px}}
    code{{overflow-wrap:anywhere}}a:hover{{color:#1e3837}}</style>
    <strong>SPECROAM　/　WEB + ANDROID</strong><h1>自主探索验收</h1>
    <p>{len(rows)} 个探索场景符合预期。{positive} 个真实模型任务通过目标断言、新会话回放和导出后的独立执行。
    其余 {len(rows)-positive} 个场景用规则策略检查错误断言、预算和循环，保留运行器原始判定。点击缩略图查看每一步。</p>
    <a href="acceptance.json">下载完整验收数据</a>
    {''.join(cards)}</html>"""
    (root / "acceptance.html").write_text(html, encoding="utf-8")
