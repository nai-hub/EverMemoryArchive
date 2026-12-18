import {localArchive} from '../plugin/workbenches/ema-friends/lib/local.mjs';
if (!process.stdout.isTTY) throw Error('请在本机交互终端查看配对码，不要重定向到日志。');
console.log('仅在自己的 EMA~异世界朋友收集 工坊中输入以下配对码，请勿转发。');
console.log(localArchive().pair);
