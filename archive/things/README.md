# 已归档：Things 待办功能（2026-12-25 移除）

用户觉得「同步 Things 待办」太麻烦，决定不在小组件里展示 Things 待办。这里保存移除前的完整实现，以备将来需要：

| 文件 | 说明 |
|---|---|
| `Workbench.js` / `WorkbenchKit.js` | 移除前、带 Things 待办功能的版本（含解析、分组、同步状态渲染、URL 跳转） |
| `Workbench-ThingsSync.js` | 由快捷指令调用、接收待办文本并写缓存的脚本 |
| `shortcut/build_shortcut.py` | 生成「Workbench 同步 Things」快捷指令文件；文件头和 `shortcuts-file-format` 备注记录了每个动作编码的真实样本出处 |
| `README-with-things.md` | 移除前的 README（含快捷指令搭建/导入说明） |

如果要恢复：把这两个主文件与现行版本做对比，把 Things 相关部分（`parseThingsLines` / `saveThings` / `loadThings` / `classifyTodos` / `renderTodos` / `renderSyncStatus` 等）合并回现行代码，而不是直接覆盖——现行版本的天气、布局在移除后有更新。
