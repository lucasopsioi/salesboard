// app/ai-provider-core.test.js — 强度映射 / 剥参重试 / 模型过滤 / Claude Code 参数 / 面板宽度 / pptx 解析 / csv
const path = require('path');
const C = require(path.join(__dirname, 'ai-provider-core.js'));
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 300) : '')); if (!c) f++; };

// 强度
ok('E1 openai 支持 minimal..xhigh，anthropic 支持 low..max，claudecode low..max', C.effortOptions('openai').join() === ',minimal,low,medium,high,xhigh' && C.effortOptions('anthropic').join() === ',low,medium,high,max' && C.effortOptions('claudecode').join() === ',low,medium,high,xhigh,max');
ok('E2 normalizeEffort：支持的原样，不支持的取最近档，空/未知为空', C.normalizeEffort('openai', 'high') === 'high' && C.normalizeEffort('openai', 'max') === 'xhigh' && C.normalizeEffort('anthropic', 'xhigh') === 'max' && C.normalizeEffort('anthropic', 'minimal') === 'low' && C.normalizeEffort('deepseek', 'high') === '' && C.normalizeEffort('openai', '') === '' && C.normalizeEffort('openai', 'bogus') === '');
ok('E3 needsBigBudget：推理模型名/开强度/gpt-5、o 系列/Claude 5 与 Opus 4.7+（默认自适应思考）为真；普通 4.1 与 haiku 4.5 无强度为假', C.needsBigBudget('deepseek', 'deepseek-v4-pro', '') && C.needsBigBudget('openai', 'gpt-4.1', 'high') && C.needsBigBudget('openai', 'gpt-5.2', '') && C.needsBigBudget('openai', 'o3', '') && C.needsBigBudget('anthropic', 'claude-sonnet-5', 'low') && C.needsBigBudget('anthropic', 'claude-opus-5', '') && C.needsBigBudget('anthropic', 'claude-fable-5-1', '') && C.needsBigBudget('anthropic', 'claude-opus-4-8', '') && !C.needsBigBudget('openai', 'gpt-4.1', '') && !C.needsBigBudget('anthropic', 'claude-haiku-4-5-20251001', '') && !C.needsBigBudget('deepseek', 'deepseek-chat', ''));

// 剥参
let r = C.stripRejectedParam({ model: 'gpt-5.2', max_tokens: 800, temperature: 0 }, "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.");
ok('S1 max_tokens → max_completion_tokens 改名', r.removed && r.body.max_completion_tokens === 800 && r.body.max_tokens === undefined && r.body.temperature === 0, r);
r = C.stripRejectedParam(r.body, "Unsupported value: 'temperature' does not support 0 with this model. Only the default (1) value is supported.");
ok('S2 temperature 被拒 → 去掉 temperature/top_p', r.removed && r.body.temperature === undefined && r.body.max_completion_tokens === 800, r);
r = C.stripRejectedParam({ model: 'gpt-4.1', reasoning_effort: 'high', messages: [] }, "Unrecognized request argument supplied: reasoning_effort");
ok('S3 reasoning_effort 被拒 → 去掉并提示', r.removed && r.body.reasoning_effort === undefined && /推理强度/.test(r.note), r);
r = C.stripRejectedParam({ model: 'x', messages: [] }, 'Invalid API key');
ok('S4 无关错误不剥参', !r.removed && r.note === '');
r = C.stripRejectedParam({ model: 'x', messages: [] }, "'temperature' is invalid");
ok('S5 文案点名但 body 里没有该参数 → 不算剥掉（避免死循环）', !r.removed);
let a = C.stripRejectedAnthropic({ model: 'claude-x', output_config: { effort: 'max' } }, { 'anthropic-beta': 'effort-2025-11-24', 'x-api-key': 'k' }, 'Unexpected value(s) for the anthropic-beta header');
ok('A1 anthropic：（网关仍带 beta 头时）beta 头被拒 → 先去头保参', a.removed && !a.headers['anthropic-beta'] && a.body.output_config && a.headers['x-api-key'] === 'k', a);
a = C.stripRejectedAnthropic(a.body, a.headers, 'output_config.effort: Extra inputs are not permitted');
ok('A2 anthropic：output_config 被拒 → 去参并提示', a.removed && !a.body.output_config && /思考强度/.test(a.note), a);
a = C.stripRejectedAnthropic(a.body, a.headers, 'credit balance is too low');
ok('A3 anthropic：无关错误不剥', !a.removed);

// 模型过滤
const oa = C.filterChatModels([{ id: 'gpt-4.1' }, { id: 'text-embedding-3-large' }, { id: 'gpt-5.2' }, { id: 'whisper-1' }, { id: 'o3' }, { id: 'gpt-4o-audio-preview' }, { id: 'dall-e-3' }, { id: 'gpt-5.2' }, { id: 'tts-1' }, { id: 'gpt-4o-mini-transcribe' }], 'openai');
ok('M1 openai：去掉 embedding/whisper/audio/dall-e/tts/transcribe，去重，新版本在前', oa.join() === 'gpt-5.2,gpt-4.1,o3', oa);
const an = C.filterChatModels(['claude-sonnet-5', 'claude-opus-5', 'claude-haiku-4-5-20251001', 'claude-fable-5-1'], 'anthropic');
ok('M2 anthropic：只留 claude*，按版本降序', an[0] === 'claude-fable-5-1' && an.length === 4 && an.indexOf('claude-haiku-4-5-20251001') === 3, an);
ok('M3 未知提供方原样去重', C.filterChatModels(['a', 'b', 'a'], 'lmstudio').length === 2);

// Claude Code
const args = C.claudeCodeArgs({ ccModel: 'opus', ccEffort: 'xhigh' });
const A = (a) => a.join('|');
ok('C1 claude 参数：-p、text、--tools ""（空串参数）、不落会话、禁 MCP/技能/钩子、追加人格、模型、强度', /^-p\|--output-format\|text\|--tools\|\|--no-session-persistence\|--strict-mcp-config\|--disable-slash-commands\|--settings\|\{"disableAllHooks":true\}\|--append-system-prompt\|.+\|--model\|opus\|--effort\|xhigh$/.test(A(args)) && args[args.indexOf('--append-system-prompt') + 1] === C.CC_PERSONA, args);
ok('C2 默认 sonnet、无强度不带 --effort、不带 --bare（--bare 会跳过凭据读取直接「未登录」）', /--model\|sonnet$/.test(A(C.claudeCodeArgs({}))) && A(C.claudeCodeArgs({})).indexOf('--effort') < 0 && C.claudeCodeArgs({}).indexOf('--bare') < 0);
const spec = C.claudeCodeSpec({ ccCmd: '  ' });
ok('C3 spec：命令空白回落 claude，stdin 喂 prompt，清嵌套环境变量，cwd=userData，严格退出，解析 exe', spec.cmd === 'claude' && spec.inputMode === 'stdin' && spec.cleanEnv === true && spec.cwdKind === 'userData' && spec.strictExit === true && spec.resolve === true);
ok('C4 settings 内联 JSON 纯 ASCII 且可解析', /^[\x20-\x7e]+$/.test(C.CC_SETTINGS) && JSON.parse(C.CC_SETTINGS).disableAllHooks === true);
const shim = C.parseCmdShim('@ECHO off\r\nGOTO start\r\n:find_dp0\r\nSET dp0=%~dp0\r\nEXIT /b\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\n"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe"   %*\r\n');
ok('C5 npm 垫片解析：拿到 bin\\claude.exe 相对路径', !!shim && shim.kind === 'exe' && /^node_modules\\@anthropic-ai\\claude-code\\bin\\claude\.exe$/.test(shim.rel), shim);
const shim2 = C.parseCmdShim('"%_prog%"  "%dp0%\\node_modules\\corplink-cli\\bin\\cli.js" %*');
ok('C6 node 脚本垫片解析：kind=js；非垫片返回 null', !!shim2 && shim2.kind === 'js' && /cli\.js$/.test(shim2.rel) && C.parseCmdShim('echo hi') === null, shim2);
ok('C7 errText：字符串/对象/嵌套/空', C.errText('x') === 'x' && C.errText({ message: 'm', type: 't' }) === 'm' && C.errText({ type: 'invalid_request_error' }) === 'invalid_request_error' && C.errText({ foo: 1 }) === '{"foo":1}' && C.errText(null) === '' && C.errText(undefined) === '');
ok('C8 cliHint：未登录/找不到命令给可操作提示，其它原样', /登录/.test(C.cliHint('Not logged in · Please run /login')) && /全路径/.test(C.cliHint('CLI 启动失败: 没找到 claude')) && C.cliHint('CLI 超时(300s)') === 'CLI 超时(300s)');

// 面板宽度
ok('W1 clampDockWidth：默认 440，下限 360，上限 min(92vw, 视口−528 侧栏+主区)', C.clampDockWidth(undefined, 1280) === 440 && C.clampDockWidth(100, 1280) === 360 && C.clampDockWidth(5000, 1000) === 472 && C.clampDockWidth(5000, 2000) === 1472 && C.clampDockWidth(700, 1600) === 700 && C.clampDockWidth(5000, 600) === 360);

// pptx XML
const sld = (title, ps, tbl) => '<p:sld><p:cSld><p:spTree>' +
  (title ? '<p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>' + title + '</a:t></a:r></a:p></p:txBody></p:sp>' : '') +
  ps.map(p => '<p:sp><p:txBody><a:p><a:r><a:t>' + p + '</a:t></a:r></a:p></p:txBody></p:sp>').join('') +
  (tbl ? '<p:graphicFrame><a:tbl>' + tbl.map(r => '<a:tr h="1"><a:tc><a:txBody><a:p><a:r><a:t>' + r[0] + '</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>' + r[1] + '</a:t></a:r></a:p></a:txBody></a:tc></a:tr>').join('') + '</a:tbl></p:graphicFrame>' : '') +
  '</p:spTree></p:cSld></p:sld>';
const slides = C.pptxSlidesFromXml({ 'ppt/slides/slide10.xml': sld('第十页', ['尾'], null), 'ppt/slides/slide2.xml': sld('', ['无标题占位 &amp; 首段当标题', '第二段'], [['国家', '销量'], ['Mexico', '1,234']]), 'ppt/slides/slide1.xml': sld('封面', ['副标题'], null), 'ppt/slideLayouts/slideLayout1.xml': sld('版式', [], null) });
ok('P1 按页码数值排序（1,2,10），不混入版式文件', slides.map(s => s.n).join() === '1,2,10', slides.map(s => s.n));
ok('P2 标题占位符识别；无占位符时首段当标题；实体解码', slides[0].title === '封面' && slides[0].paras.join() === '副标题' && slides[1].title === '无标题占位 & 首段当标题' && slides[1].paras.join() === '第二段', slides.slice(0, 2));
ok('P3 表格行列提取', slides[1].tables.length === 1 && slides[1].tables[0].map(r => r.join('/')).join(';') === '国家/销量;Mexico/1,234', slides[1].tables);

// csv
const rows = C.csvToRows('a,b\n"x, y","he said ""hi"""\r\n1,2\n');
ok('V1 csv：引号内逗号/双引号转义/CRLF', rows.length === 3 && rows[1][0] === 'x, y' && rows[1][1] === 'he said "hi"' && rows[2].join() === '1,2', rows);
ok('V2 csv maxRows 截断', C.csvToRows('1\n2\n3\n4', 2).length === 2);

// 提供方显示名
ok('L1 providerLabel 各家 + 强度后缀（未知档位显示原值，不出 undefined）', C.providerLabel({ provider: 'claudecode', ccModel: 'opus', ccEffort: 'max' }) === 'Claude Code opus·最大' && C.providerLabel({ provider: 'openai', oaModel: 'gpt-5.2' }) === 'OpenAI gpt-5.2' && C.providerLabel({ provider: 'anthropic', anModel: 'claude-opus-5', anEffort: 'high' }) === 'Claude claude-opus-5·高' && C.providerLabel({ provider: 'openai', oaModel: 'x', oaEffort: 'weird' }) === 'OpenAI x·weird' && C.providerLabel({}) === 'DeepSeek deepseek-chat');

console.log(f ? (f + ' FAILED') : 'ALL PASS'); process.exit(f ? 1 : 0);
