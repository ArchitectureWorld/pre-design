# 前策试验支线交接：单一历史结论的时点返修

最新原件阶段中的已归档独立审查若明确指出一个结论把不同事项归为同一基准年，且同源原件引文足以独立核对不同年份，允许定点修改该结论后接受新的独立审核。已有结论、其他章节、原件及已发布预览保留；不重做整节或刷新资料。

86 项回归通过，含隔离 PostgreSQL；真实原件任务只读核验绑定到一条意见与固定的候选，已通过章节不允许重复执行。上线结果以既定 4320 的原件运行和独立审核为准。

上一轮交接见父提交 `65efafb6cd4427995c062f0d9165255ac81d40c6`。

## Reviewed stage refresh

A later independently reviewed source-only run may write a new stage from the latest verified published stage if it strictly adds approved sections without dropping any previously approved section. The original frozen dossier and initial editorial-copy proof remain immutable. Every intervening preview must have an exact writer, archived run, parent and publication receipt. Old or mismatched previews, non-improving rosters, new materials, unrelated discussion, and uncovered sections still fail closed. A staged refresh does not publish or claim final acceptance.

Validation: 73 focused regressions plus a read-only service-database proof for the current and stale base choices. Render and human-facing visual quality must be validated separately.

### Reviewed-stage dense page fitting

Measured text overflow in a verified stage can allocate the existing native text bands or split an untouched section into adjacent leaves. Keeps each whole authored paragraph, bullet, table cell, evidence list, and logical section number. Ordinary previews, custom layouts, protected media, and anomalous widths are unchanged. Browser fit still must pass; on failure the prior preview remains current.

Simultaneous measured table-and-claim overflow uses the same companion separation even for one-line text clipping. The now-empty text band on the data-only leaf is reclaimed without resizing the type or touching table rows.
