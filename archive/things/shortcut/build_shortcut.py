#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
生成「Workbench 同步 Things」快捷指令文件（.shortcut，二进制 plist）。

    python3 shortcut/build_shortcut.py                 # 生成正式版（末尾调用 Scriptable）
    python3 shortcut/build_shortcut.py --test          # 生成测试版（末尾改为输出文本，可在 Mac 上用 shortcuts run 验证）

快捷指令内容：
    1. 调整日期：明天 → 取一天的开始            （= 明天 00:00）
    2. 查找项（Things）：类型=待办、状态=未完成、开始日期 早于 上一步；按开始日期升序；上限 50
    3. 对每个项目重复：格式化日期(开始日期 → yyyy-MM-dd) → 文本 = 标题¦日期¦¦是否晚间
    4. Scriptable：运行内联脚本，把文本交给 WorkbenchKit 写入缓存

动作编码不是猜的，全部照抄真实样本（2016–2026 年快捷指令 App 的 WFWorkflow 格式）：
    Things 动作      —— Things 官方画廊的示例快捷指令（culturedcode.com/things/support/articles/2955145）
    Scriptable 动作  —— iCloud 上公开分享的已签名快捷指令（含 9 处 UnifiedRunScriptIntent）
    重复/文本/调整日期/变量 —— 上述样本中的同款写法
样本里的关键事实：
    · 「查找项」的动作标识符是 <bundle>.TAIItemEntity，筛选条件放在 WFContentItemFilter
    · 筛选运算符：4=是（枚举/布尔/文本），0=早于，2=介于，1002=是今天，99=包含，5=不是
    · 变量在文本里用 U+FFFC 占位，attachmentsByRange 以 UTF-16 偏移定位
"""
import argparse
import plistlib
import uuid

SEP = '¦'          # 字段分隔符，与 WorkbenchKit.parseThingsLines 一致
OBJ = '\uFFFC'     # 变量占位符（每个变量占 1 个 UTF-16 单元）
TEAM_THINGS = 'JLMPQHK86H'
TEAM_SCRIPTABLE = '8NQFWJHC63'


def uid():
    return str(uuid.uuid4()).upper()


def ref(uuid_, name):
    """引用某个动作的输出"""
    return {'Value': {'OutputUUID': uuid_, 'Type': 'ActionOutput', 'OutputName': name}, 'WFSerializationType': 'WFTextTokenAttachment'}


def prop(name, *aggr):
    """「重复项目」的某个属性，可叠加日期格式等变换"""
    return {'VariableName': 'Repeat Item', 'Type': 'Variable',
            'Aggrandizements': [{'PropertyUserInfo': name, 'Type': 'WFPropertyVariableAggrandizement', 'PropertyName': name}] + list(aggr)}


def token_string(text, attachments):
    """带变量的文本：text 里用 U+FFFC 占位；attachments = {偏移: 变量}"""
    return {'Value': {'string': text, 'attachmentsByRange': {f'{{{pos}, 1}}': var for pos, var in attachments.items()}},
            'WFSerializationType': 'WFTextTokenString'}


def enumeration(value, title):
    return {'Value': {'value': value, 'title': {'key': title}, 'identifier': value},
            'WFSerializationType': 'WFLinkDynamicOptionSubstitutableState'}


def build(test=False, limit=50):
    u = {k: uid() for k in ('adjust', 'find', 'rep_start', 'fmt', 'text', 'rep_end', 'final')}
    group = uid()

    actions = []
    actions.append({
        'WFWorkflowActionIdentifier': 'is.workflow.actions.comment',
        'WFWorkflowActionParameters': {'WFCommentActionText':
            'Workbench · 同步 Things 待办\n\n'
            '查找 Things 中「未完成、开始日期早于明天（即今天 + 逾期）」的待办，整理成文本后交给 Scriptable 写入缓存，'
            '供「Workbench」小组件显示。\n\n'
            '本快捷指令由 WorkbenchKit 项目的 shortcut/build_shortcut.py 生成，请勿手动修改。'},
    })

    # 1. 明天 00:00（照抄 Things 官方「Show Urgent Deadlines」）
    actions.append({
        'WFWorkflowActionIdentifier': 'is.workflow.actions.adjustdate',
        'WFWorkflowActionParameters': {'WFDate': 'Tomorrow', 'WFAdjustOperation': 'Get Start of Day', 'UUID': u['adjust']},
    })

    # 2. 查找项（照抄 Things 官方「Show Kicked Cans」「Show Urgent Deadlines」）
    actions.append({
        'WFWorkflowActionIdentifier': 'com.culturedcode.ThingsMac.TAIItemEntity',
        'WFWorkflowActionParameters': {
            'WFContentItemInputParameter': 'Library',
            'WFContentItemLimitEnabled': True,
            'WFContentItemLimitNumber': float(limit),
            'WFContentItemSortProperty': 'startDate',
            'WFContentItemSortOrder': 'Oldest First',
            'WFContentItemFilter': {
                'Value': {
                    'WFActionParameterFilterPrefix': 1,          # 满足全部条件
                    'WFContentPredicateBoundedDate': False,
                    'WFActionParameterFilterTemplates': [
                        {'Operator': 4, 'Values': {'Unit': 4, 'Enumeration': enumeration('todo', 'To-Do')}, 'Removable': True, 'Property': 'type'},
                        {'Operator': 4, 'Values': {'Unit': 4, 'Enumeration': enumeration('open', 'Open')}, 'Removable': True, 'Property': 'status'},
                        {'Operator': 0, 'Values': {'Unit': 4, 'Date': ref(u['adjust'], 'Adjusted Date')}, 'Removable': True, 'Property': 'startDate'},
                    ],
                },
                'WFSerializationType': 'WFContentPredicateTableTemplate',
            },
            'AppIntentDescriptor': {'TeamIdentifier': TEAM_THINGS, 'BundleIdentifier': 'com.culturedcode.ThingsMac',
                                    'Name': 'Things', 'AppIntentIdentifier': 'TAIItemEntity', 'ActionRequiresAppInstallation': True},
            'UUID': u['find'],
        },
    })

    # 3. 对每个项目重复（照抄 Things 官方「Move to This Evening」）
    actions.append({
        'WFWorkflowActionIdentifier': 'is.workflow.actions.repeat.each',
        'WFWorkflowActionParameters': {'WFInput': ref(u['find'], 'Items'), 'GroupingIdentifier': group, 'WFControlFlowMode': 0},
    })

    # 3a. 格式化日期：取「重复项目」的开始日期 → yyyy-MM-dd（照抄同一样本，只换了属性名和格式）
    actions.append({
        'WFWorkflowActionIdentifier': 'is.workflow.actions.format.date',
        'WFWorkflowActionParameters': {
            'WFDateFormatStyle': 'Custom', 'WFDateFormat': 'yyyy-MM-dd', 'UUID': u['fmt'],
            'WFDate': token_string(OBJ, {0: prop('startDate')}),
        },
    })

    # 3b. 文本：标题 ¦ 开始日期 ¦ (截止日期留空) ¦ 是否晚间
    actions.append({
        'WFWorkflowActionIdentifier': 'is.workflow.actions.gettext',
        'WFWorkflowActionParameters': {
            'UUID': u['text'],
            'WFTextActionText': token_string(OBJ + SEP + OBJ + SEP + SEP + OBJ, {
                0: prop('title'), 2: ref(u['fmt'], 'Formatted Date'), 5: prop('evening'),
            }),
        },
    })
    actions.append({
        'WFWorkflowActionIdentifier': 'is.workflow.actions.repeat.each',
        'WFWorkflowActionParameters': {'UUID': u['rep_end'], 'GroupingIdentifier': group, 'WFControlFlowMode': 2},
    })

    # 4. 交给 Scriptable（照抄公开分享快捷指令中的 dk.simonbs.Scriptable.UnifiedRunScriptIntent）
    results = ref(u['rep_end'], 'Repeat Results')
    if test:
        actions.append({
            'WFWorkflowActionIdentifier': 'is.workflow.actions.output',
            'WFWorkflowActionParameters': {'UUID': u['final'], 'WFOutput': results},
        })
    else:
        inline_js = (
            "// Workbench · 同步 Things 待办（由快捷指令末尾调用，请勿修改）\n"
            "const text = args.shortcutParameter != null ? String(args.shortcutParameter) : (args.plainTexts || []).join('\\n');\n"
            "const kit = importModule('WorkbenchKit');\n"
            "kit.saveThings(kit.parseThingsLines(text));\n"
            "Script.complete();\n"
        )
        actions.append({
            'WFWorkflowActionIdentifier': 'dk.simonbs.Scriptable.UnifiedRunScriptIntent',
            'WFWorkflowActionParameters': {
                'source': 'javaScript',
                'inputType': 'text',
                'text': results,
                'javaScript': inline_js,
                'ShowWhenRun': False,
                'AppIntentDescriptor': {'TeamIdentifier': TEAM_SCRIPTABLE, 'BundleIdentifier': 'dk.simonbs.Scriptable',
                                        'Name': 'Scriptable', 'AppIntentIdentifier': 'UnifiedRunScriptIntent'},
                'UUID': u['final'],
            },
        })

    return {
        'WFWorkflowActions': actions,
        'WFWorkflowClientVersion': '3303.0.4',
        'WFWorkflowHasOutputFallback': False,
        'WFWorkflowHasShortcutInputVariables': False,
        'WFWorkflowIcon': {'WFWorkflowIconStartColor': 946986751, 'WFWorkflowIconGlyphNumber': 59782},
        'WFWorkflowImportQuestions': [],
        'WFWorkflowInputContentItemClasses': ['WFAppContentItem', 'WFAppStoreAppContentItem', 'WFArticleContentItem', 'WFContactContentItem',
                                              'WFDateContentItem', 'WFEmailAddressContentItem', 'WFFolderContentItem', 'WFGenericFileContentItem',
                                              'WFImageContentItem', 'WFiTunesProductContentItem', 'WFLocationContentItem', 'WFMapLinkContentItem',
                                              'WFPDFContentItem', 'WFPhoneNumberContentItem', 'WFRichTextContentItem', 'WFSafariWebPageContentItem',
                                              'WFStringContentItem', 'WFURLContentItem'],
        'WFWorkflowMinimumClientVersion': 900,
        'WFWorkflowMinimumClientVersionString': '900',
        'WFWorkflowOutputContentItemClasses': [],
        'WFQuickActionSurfaces': [],
        'WFWorkflowTypes': [],
    }


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--test', action='store_true', help='生成测试版：末尾输出文本而不是调用 Scriptable')
    ap.add_argument('--limit', type=int, default=50, help='最多取多少条待办')
    ap.add_argument('--out', help='输出文件路径')
    a = ap.parse_args()
    out = a.out or ('WB-测试-Things查找.shortcut' if a.test else 'Workbench 同步 Things.shortcut')
    with open(out, 'wb') as f:
        plistlib.dump(build(test=a.test, limit=a.limit), f, fmt=plistlib.FMT_BINARY, sort_keys=True)
    print('已生成', out)
