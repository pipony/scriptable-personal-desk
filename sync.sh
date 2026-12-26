#!/bin/zsh
# 把脚本同步到 Scriptable 的 iCloud 容器（iPhone/iPad 上的 Scriptable 会自动识别）。
# 注意：不是 iCloud 云盘根目录下的普通文件夹，而是 App 自己的容器：
#   ~/Library/Mobile Documents/iCloud~dk~simonbs~Scriptable/Documents
# 用法：./sync.sh
set -e
DEST="$HOME/Library/Mobile Documents/iCloud~dk~simonbs~Scriptable/Documents"
if [ ! -d "$DEST" ]; then
  echo "找不到 Scriptable 的 iCloud 容器：$DEST"
  echo "请先在 iPhone 上打开一次 Scriptable（并确认系统已为它开启 iCloud 云盘）。"
  exit 1
fi
cd "$(dirname "$0")"
# 注意：iPhone 上的 Scriptable 会给 Workbench.js / WorkbenchKit.js 文件头自动补 3 行元数据注释
# （// Variables used by Scriptable. / icon-color / icon-glyph），所以手机上的文件比本地多 3 行，
# 这是正常的。所以「更新后」不要用 cmp 对比整个文件；要看正文是否一致，去掉前 3 行再比。
cp Workbench.js WorkbenchKit.js Workbench-BatteryNotify.js WB-Diag.js "$DEST/"
# 已移除的脚本：从手机目录里清掉，避免留下不能用的死脚本
for gone in Workbench-ThingsSync.js; do [ -f "$DEST/$gone" ] && rm -f "$DEST/$gone" && echo "已从 Scriptable 移除：$gone"; done
echo "已同步到 Scriptable："
ls -la "$DEST" | grep -E 'Workbench|\.js$'
