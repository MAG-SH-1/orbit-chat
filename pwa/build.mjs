import fs from 'node:fs';
import zlib from 'node:zlib';
import esbuild from 'esbuild';
import { minify } from '/workspace/lex117/node_modules/terser/dist/bundle.min.js';

const mainnet = process.argv.includes('--mainnet') || process.env.ORBIT_NETWORK === 'mainnet';
const deploy = JSON.parse(fs.readFileSync(mainnet
  ? '/workspace/lex125-msg/mvp/pwa/mainnet-config.json'
  : '/workspace/lex125-msg/mvp/hook/deploy-result.json', 'utf8'));
if (mainnet && deploy.app !== 'roRBitK2QzXpuVsHsMgyZ5UbLp2pQAaBf') throw new Error('Wrong mainnet app account');

const res = await esbuild.build({
  entryPoints: ['/workspace/lex125-msg/mvp/pwa/src/app.js'],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2022'],
  define: {
    '__APP_ACCOUNT__': JSON.stringify(deploy.app),
    '__HOOK_NS__': JSON.stringify(deploy.namespace),
    '__ORBIT_MAINNET__': JSON.stringify(mainnet),
    '__ORBIT_START_LEDGER__': JSON.stringify(mainnet ? deploy.startLedger : -1),
    '__ORBIT_MAINNET_GROUP__': mainnet ? JSON.stringify(deploy.group) : 'null',
  },
  plugins: [{
    name: 'orbit-network',
    setup(build) {
            build.onResolve({ filter: /^\.\/translation\/pins\.js$/ }, () => mainnet ? ({ path: "/workspace/lex125-msg/mvp/pwa/src/translation/pins-mainnet.js" }) : undefined);
build.onResolve({ filter: /^\.\/network\.js$/ }, args => ({ path: '/workspace/lex125-msg/mvp/pwa/src/network.js', namespace: 'orbit-network' }));
      build.onLoad({ filter: /.*/, namespace: 'orbit-network' }, args => {
        const values = mainnet
          ? { IS_MAINNET: true, NETWORK_ID: 21337, NETWORK_NAME: 'Xahau Mainnet', XAMAN_NETWORK: 'XAHAU', EXPLORER_BASE: 'https://xahauwin.com', RPC_HTTP: 'https://xahau.network', RPC_WS: 'wss://xahau.network', START_LEDGER: deploy.startLedger, MAINNET_GROUP: deploy.group }
          : { IS_MAINNET: false, NETWORK_ID: 21338, NETWORK_NAME: 'Xahau Testnet', XAMAN_NETWORK: 'XAHAUTESTNET', EXPLORER_BASE: 'https://testnet.xahauwin.com', RPC_HTTP: 'https://xahau-test.net', RPC_WS: 'wss://xahau-test.net', START_LEDGER: -1, MAINNET_GROUP: null };
        const contents = Object.entries(values).map(([k, v]) => 'export const ' + k + '=' + JSON.stringify(v) + ';').join('\n')
          + '\nexport const storageKey = key => ' + (mainnet ? "'mainnet_' + key" : 'key') + ';';
        return { contents, loader: 'js' };
      });
    },
  }],
  write: false,
});
let bundle = res.outputFiles[0].text
  .replaceAll('__APP_ACCOUNT__', deploy.app)
  .replaceAll('__HOOK_NS__', deploy.namespace);

const css = `*{box-sizing:border-box;margin:0;padding:0}
html,body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#dfe8ff;background:#02040a;min-height:100vh}
body{touch-action:manipulation}
svg{width:18px;height:18px;flex:none;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
svg.qr{width:168px;height:168px;stroke:none;border-radius:10px;background:#fff;display:block;margin:8px auto}
button,input,a{font:inherit;color:inherit}
button{cursor:pointer}
#app{display:flex;justify-content:center;min-height:100vh;background:#02040a}
.phone{position:relative;width:100%;max-width:420px;min-height:100vh;height:100vh;overflow:hidden;background:radial-gradient(ellipse at 50% 12%,#14224a 0%,#060a18 62%,#02040a 100%);display:flex;flex-direction:column;isolation:isolate}
.btn.newchat-btn{width:auto;flex:none;min-height:38px;padding:8px 12px;font-size:13px;white-space:nowrap}
.top-title{flex:1;min-width:0}.top-title .brand{white-space:nowrap;letter-spacing:1.5px;font-size:15px}
.wallet-content{overflow-y:auto}.wallet-content>*{flex:none}
.toggle{display:flex;justify-content:space-between;align-items:center;gap:10px;margin:14px 0 8px;font-size:14px;font-weight:600;cursor:pointer}
.toggle input{width:20px;height:20px;accent-color:#638fff;flex:none}
.history-card p{line-height:1.45;margin-top:6px}.warn-text{color:#ffd166}
.history-card .btn{font-size:13px;padding:9px 6px;min-height:42px}
.help-link{background:none;border:0;color:#a5c0ff;font-size:13px;text-decoration:underline;padding:8px 0;white-space:nowrap}
.help h3{font-size:14px;margin:16px 0 5px}.help p{font-size:13px;line-height:1.5;color:#b3c0df}
.bubble.unavailable{opacity:.75;font-style:italic}
.label-field{display:block;font-size:12px;color:#a5c0ff;margin:14px 0 7px}
.loading{display:inline-flex;align-items:center;gap:6px;text-transform:none;letter-spacing:0}
.spinner{display:inline-block;width:12px;height:12px;border:2px solid #36518c;border-top-color:#a5c0ff;border-radius:50%;animation:spin .7s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
#search-results{max-height:42vh;overflow-y:auto;flex:none}
#search-results:not(:empty){margin-bottom:4px}
.content{padding:16px 18px 18px;display:flex;flex:1;min-height:0;flex-direction:column}
.scroll{flex:1;min-height:0;overflow-y:auto;padding-bottom:10px}
.spacer{flex:1;min-height:8px}
.brand{text-align:center;font-size:15px;letter-spacing:4px;text-transform:uppercase;color:#8fb4ff;font-weight:600;margin-top:6px}
.sub{text-align:center;font-size:12px;color:#8493b8;margin-top:4px}
.hero{width:136px;height:136px;margin:14px auto 12px;position:relative;display:flex;align-items:center;justify-content:center;border-radius:50%;border:1px solid #3b5ba5;box-shadow:0 0 32px #3a7bff30,inset 0 0 28px #3a7bff25}
.hero:before,.hero:after{content:"";position:absolute;border-radius:50%;border:1px solid #9b6bff66}
.hero svg{position:relative;z-index:1;width:48px;height:48px;color:#dceaff;stroke-width:1.3;filter:drop-shadow(0 0 10px #4d8dff)}
h1{font-size:24px;line-height:1.2;font-weight:300;color:#fff;letter-spacing:-.3px}
h3{font-size:17px;font-weight:600;color:#fff}
.center{text-align:center}.muted{color:#8a98bb}.small{font-size:12px}.mono{font-family:ui-monospace,Menlo,monospace;font-size:12px}
.card{background:#0b1430dd;border:1px solid #23345f;border-radius:14px;padding:12px 14px}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:46px;padding:11px 14px;border-radius:12px;border:1px solid #638fff;background:linear-gradient(110deg,#326de0,#6c54d9);color:#fff;font-size:15px;font-weight:600}
.btn:disabled{opacity:.5}
.secondary{background:#0d1838;border-color:#2e4274;color:#dce6ff}
.key{background:#b91c1c;border:1px solid #ff5a5a;color:#fff}
.xaman{background:#5637d8;border-color:#9b85ff}
.hint{font-size:11.5px;color:#8a98bb;text-align:center;margin-top:6px}
.or{display:flex;align-items:center;gap:12px;color:#7180a5;font-size:11px;margin:11px 0;text-transform:uppercase;letter-spacing:1px}
.or:before,.or:after{content:"";height:1px;background:#23345f;flex:1}
.input{width:100%;border:1px solid #2c3e6b;background:#060c20dd;border-radius:11px;padding:0 12px;height:44px;color:#e8efff;font-size:16px;outline:none}
.input:focus{border-color:#5b8cff}
.searchbox{display:flex;align-items:center;gap:8px;border:1px solid #2c3e6b;background:#060c20dd;border-radius:11px;padding:0 12px;height:42px;color:#8595b9}
.searchbox input{border:0;background:none;flex:1;color:#e8efff;font-size:16px;outline:none}
.pill{display:inline-flex;align-items:center;gap:5px;border:1px solid #2fd28a;background:#0f2a1e;color:#5ff0a8;font-size:11px;padding:5px 10px;border-radius:20px}
.warn{background:#302414;border-color:#b88a38;color:#ffd166}
.save{display:flex;gap:10px;align-items:center;justify-content:space-between;background:#0b1430dd;border:1px solid #23345f;border-radius:13px;padding:10px 12px}
.save .txt{font-size:11.5px;line-height:1.4;color:#a4b0ce}
.save .btn{width:auto;min-height:36px;padding:8px 10px;font-size:12px;white-space:nowrap;border-radius:8px;gap:5px}
.note{font-size:11.5px;line-height:1.5;color:#8d9bbd;text-align:center}
.row{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12.5px;padding:8px 0;border-bottom:1px solid #1a2850}
.row:last-child{border:0}.row .k{color:#8a98bb}
.top{display:flex;justify-content:space-between;align-items:center;gap:10px}
.user-avatar{overflow:hidden}.user-avatar img{width:100%;height:100%;object-fit:cover}.user-avatar svg{width:100%;height:100%;fill:none;stroke:none}
.avatar.avatar-sm{width:26px;height:26px;display:inline-flex}.person-label{display:inline-flex;align-items:center;gap:7px;min-width:0;overflow-wrap:anywhere}
.avatar-modes{display:grid;grid-template-columns:repeat(4,1fr);gap:5px}.avatar-modes .btn{padding:6px 2px;font-size:11px;min-height:36px}
.avatar-modes .selected,.avatar-nft.selected{border-color:#8fb4ff;background:#1c3c7c;outline:1px solid #8fb4ff}
.avatar-nfts{display:grid;grid-template-columns:repeat(3,1fr);gap:7px}.avatar-nft{min-width:0;padding:5px;border:1px solid #35519a;border-radius:10px;background:#0e1c42;color:#dfe8ff;display:flex;flex-direction:column;gap:4px}
.avatar-nft img,.avatar-nft-empty{width:100%;aspect-ratio:1;object-fit:cover;border-radius:6px}.avatar-nft-empty{display:flex;align-items:center;justify-content:center;font-size:10px;color:#8fb4ff;text-align:center}
.avatar-nft-name{width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px}
.avatar{width:42px;height:42px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:15px;flex:none;background:linear-gradient(145deg,#254c9b,#17264f);border:1px solid #466cba;color:#e8f0ff}
.me{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:12px 0;padding:10px 12px;border:1px solid #23345f;background:#0b1430cc;border-radius:12px}
.keybtn{background:#b91c1c;border:1px solid #ff5a5a;border-radius:7px;padding:6px 9px;color:#fff;font-size:11.5px;font-weight:600;display:flex;align-items:center;gap:4px}
.keybtn svg{width:13px;height:13px}
.section{display:flex;justify-content:space-between;align-items:center;font-size:11px;letter-spacing:1.3px;text-transform:uppercase;color:#8fb4ff;margin:14px 0 8px;font-weight:600}
.section .link{letter-spacing:0;text-transform:none;color:#8fb4ff;font-weight:500;cursor:pointer}
.chat{display:flex;align-items:center;gap:11px;padding:11px;background:#0b1430cc;border:1px solid #23345f;border-radius:14px;margin-bottom:8px;cursor:pointer}
#chat-pin-menu{position:fixed;z-index:9000;min-width:140px;padding:5px;border:1px solid #638fff;border-radius:10px;background:#0d1838;box-shadow:0 4px 16px #0008}
#chat-pin-menu button{display:block;width:100%;min-height:40px;padding:8px 14px;border:0;border-radius:6px;background:transparent;color:#dfe8ff;text-align:left;font-size:14px;cursor:pointer}
#chat-pin-menu button:hover,#chat-pin-menu button:focus-visible{background:#3155aa}
.chat .pin-chat{min-width:34px;width:34px;padding:4px;opacity:.65}
.chat .pin-chat[aria-pressed=true]{opacity:1;background:#3155aa55;border-color:#638fff}
.chat .pin-marker{flex:none}
#conversation-results .chat{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
@media(max-width:360px){#conversation-results .chat{gap:6px;padding:8px}}
.chatbody{min-width:0;flex:1}.line{display:flex;align-items:center;gap:5px}
.name{font-size:14px;font-weight:600;color:#edf2ff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lock{width:13px;height:13px;color:#8fb4ff}
.time{margin-left:auto;font-size:10.5px;color:#8290b3;white-space:nowrap}
.preview{font-size:12px;color:#9aa7c6;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nav{margin-top:auto;height:66px;flex:none;border-top:1px solid #223157;background:#060b1cf2;display:flex;align-items:center;justify-content:space-around}
.navbtn{background:none;border:0;display:flex;flex-direction:column;align-items:center;gap:3px;font-size:10.5px;color:#7d8bb0;padding:6px 14px}
.navbtn.active{color:#9bbcff}
.hide-chat{flex:none;min-width:44px;min-height:40px;border:1px solid #ffffff25;border-radius:8px;background:transparent;color:#aab;font-size:12px;padding:6px 8px;cursor:pointer}.hidden-toggle{margin:12px 0;min-height:42px}
.emoji-btn,.emoji-tabs button,.emoji-grid button,.emoji-recent button{flex:none;border:0;background:transparent;color:inherit;font-size:21px;cursor:pointer;border-radius:8px;min-width:32px;min-height:36px;padding:2px}
#emoji-panel:not(:empty){border-top:1px solid #ffffff20;padding:4px 0 6px}
.emoji-tabs,.emoji-recent{display:flex;gap:2px;align-items:center;overflow-x:auto}
.emoji-tabs{justify-content:space-around}.emoji-tabs button[aria-pressed=true]{background:#ffffff20}
.emoji-recent{border-bottom:1px solid #ffffff15}.emoji-recent span{margin-right:4px}
.emoji-grid{display:grid;grid-template-columns:repeat(8,1fr);max-height:132px;overflow-y:auto}.emoji-grid button{min-width:0}
.chathead{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid #223157;background:#080f25b8}
.chathead .avatar{width:38px;height:38px}.back{background:none;border:0;display:flex;color:#a5bfff;padding:4px}
.messages{flex:1;min-height:0;overflow-y:auto;padding:12px 14px;display:flex;flex-direction:column;gap:10px}
.day{text-align:center;color:#8391b5;font-size:12px;margin:12px 8px;line-height:1.5}
.day-sep{display:flex;justify-content:center;margin:12px 8px}
.pinned-banner:not(:empty){display:flex;align-items:center;gap:6px;padding:6px 10px;background:#101c3a;border-bottom:1px solid #2c4278;flex:none}
.pinned-open{flex:1;min-width:0;display:flex;align-items:center;gap:8px;background:none;border:0;border-left:3px solid #8fb4ff;color:#dfe8ff;text-align:left;padding:3px 8px;cursor:pointer}
.pinned-text{display:flex;flex-direction:column;min-width:0;font-size:12px}.pinned-text b{color:#8fb4ff}.pinned-text span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pinned-next{flex:none;background:none;border:1px solid #2c4278;border-radius:8px;color:#c5d4f5;padding:6px 8px;cursor:pointer}
.day-sep span{background:#172445;color:#c5d4f5;border:1px solid #2c4278;border-radius:999px;padding:3px 12px;font-size:12px;line-height:1.4}
.info{display:flex;gap:8px;align-items:flex-start;padding:9px 11px;border:1px solid #23345f;background:#0b1430cc;border-radius:12px;font-size:11px;line-height:1.45;color:#99a8ca}
.info svg{width:15px;height:15px;color:#8fb4ff;margin-top:1px}
.bubble{max-width:85%;padding:10px 12px 8px;border-radius:15px 15px 15px 4px;background:#111d3ef2;border:1px solid #293d6b;font-size:14px;line-height:1.42;align-self:flex-start;color:#e5ecff;word-break:break-word}
.bubble.out{align-self:flex-end;background:linear-gradient(135deg,#23499d,#3d397f);border-color:#5275cf;border-radius:15px 15px 4px 15px}
.meta{display:flex;align-items:center;justify-content:flex-end;gap:7px;margin-top:6px;font-size:10px;color:#9eb0d6;white-space:nowrap}
.meta .ok{color:#70e8b2}
.composer{padding:10px 14px 16px;border-top:1px solid #223157;background:#060b1cf2}
.compose{display:flex;gap:8px}.msg-in{flex:1;height:44px;border-radius:22px}.send{width:44px;height:44px;border-radius:50%;padding:0;flex:none}
.cost{display:flex;justify-content:space-between;gap:6px;font-size:10.5px;color:#8a98bb;margin:7px 2px 0}
.cost svg{width:12px;height:12px;vertical-align:-2px}
.address{margin:8px 0 6px;background:#050a1c;border:1px solid #2d4070;border-radius:10px;padding:10px;display:flex;justify-content:space-between;align-items:center;gap:8px}
.copy{font-size:12px;color:#9bbcff;border:0;background:none;display:flex;gap:4px;align-items:center;white-space:nowrap}
.banner{padding:8px 11px;border-radius:10px;font-size:12px;margin:8px 0;line-height:1.4}
.banner.ok{background:#0f2a1e;border:1px solid #2fd28a;color:#7ff4ba}
.banner.err{background:#2d1215;border:1px solid #d94c4c;color:#ffa3a3}
.modal-bg{position:fixed;inset:0;background:#02040acc;display:flex;align-items:center;justify-content:center;padding:18px;z-index:50}
.modal{width:100%;max-width:360px;max-height:88vh;overflow-y:auto;background:#0b1430;border:1px solid #2e4274;border-radius:16px;padding:16px}
.badge{display:inline-flex;align-items:center;justify-content:center;min-width:19px;height:19px;padding:0 5px;border-radius:10px;background:#3a7bff;color:#fff;font-size:11px;font-weight:700;flex:none}
.navbtn{position:relative}.navbtn .badge{position:absolute;top:2px;right:4px;min-width:17px;height:17px;font-size:10px}
.role-label{display:inline-flex;align-items:center;flex:none;margin-left:2px;padding:1px 6px;border-radius:6px;font:600 10px/1.4 -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;white-space:nowrap;vertical-align:middle}
.role-admin{color:#f3d99b;background:#d6ad4726;border:1px solid #d6ad4755}.role-moderator{color:#9fe0d0;background:#48bda226;border:1px solid #48bda255}
.person-label{flex-wrap:wrap;row-gap:3px}.group-member{flex-wrap:wrap;gap:6px;padding:5px 0}.member-actions{display:flex;gap:4px;flex-wrap:wrap;margin-left:auto}
.group-member .hide-chat{min-height:32px;padding:4px 6px;min-width:32px;font-size:11px}
.pending-invites{margin:0 0 10px;border-color:#638fff;flex:none}.pending-invites>.small{font-weight:600;margin-bottom:6px}.pending-invite+.pending-invite{border-top:1px solid #293d6b;margin-top:8px;padding-top:8px}
.action-progress{display:inline-flex;align-items:center;justify-content:center;gap:6px;cursor:wait;opacity:.9}
.action-spinner{display:inline-block;width:12px;height:12px;flex:none;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:action-spin .7s linear infinite}
@keyframes action-spin{to{transform:rotate(360deg)}}
#group-action-toast{position:fixed;z-index:100;top:12px;left:50%;transform:translateX(-50%);width:min(390px,calc(100% - 28px));box-shadow:0 6px 24px #0009;overflow-wrap:anywhere}
#group-action-toast.ok{background:#103d30}#group-action-toast.err{background:#4b1821}
.g-tag{font-size:10px;padding:1px 6px;border-radius:6px;background:#192c5c;color:#9bbcff;border:1px solid #35569c;flex:none}
.sender{font-size:11px;color:#8fb4ff;font-weight:600;margin-bottom:4px;display:flex;justify-content:space-between;align-items:center;gap:8px}
.hide-u{background:none;border:0;color:#7e8eb4;font-size:10px;text-decoration:underline;padding:0}
.inv-card{border:1px solid #3d5ea8;background:#0e1c42;border-radius:11px;padding:9px;margin-top:2px}
.inv-card .btns{display:flex;gap:6px;margin-top:8px}.inv-card .btn{min-height:34px;padding:6px 10px;font-size:12px}
.tabs{display:flex;gap:6px;margin:10px 0}.tabs button{flex:1;min-height:34px;padding:6px;border-radius:9px;border:1px solid #2e4274;background:#0d1838;color:#b8c7ea;font-size:12px}
.tabs button.active{background:#2d56bd;border-color:#638fff;color:#fff}
.top-btns{display:flex;gap:6px;flex:none}

.tip-message-row{display:flex;align-items:center;gap:4px;align-self:flex-start;max-width:100%;min-width:0}
.tip-message-row.own{align-self:flex-end;flex-direction:row-reverse}
.tip-message-row>.bubble{max-width:calc(100% - 76px);min-width:0;flex:0 1 auto}
.tip-message-row.own>.bubble{max-width:calc(100% - 40px)}
.message-actions{display:flex;align-items:center;flex:none;gap:0}
.tip-plus,.reply-button{width:32px;height:36px;border:0;background:transparent;color:#a5b6dd;opacity:.18;font-size:20px;line-height:1;border-radius:10px;padding:0;transition:opacity .15s;touch-action:manipulation}
.reply-button{font-size:17px}
.tip-message-row:hover .tip-plus,.tip-message-row:hover .reply-button,.tip-message-row:focus-within .tip-plus,.tip-message-row:focus-within .reply-button,.tip-plus:hover,.reply-button:hover{opacity:1}
.tip-plus:hover,.reply-button:hover{background:#1b2b55;color:#fff}
@media(hover:none){.tip-plus,.reply-button{width:36px;height:42px;opacity:.42}.tip-message-row>.bubble{max-width:calc(100% - 80px)}.tip-message-row.own>.bubble{max-width:calc(100% - 44px)}.tip-plus:active,.reply-button:active{opacity:1;background:#1b2b55}}
#tip-mini-menu{position:fixed;z-index:150;display:flex;align-items:center;gap:3px;padding:5px;border:1px solid #3b528c;border-radius:14px;background:#101c3bfa;box-shadow:0 8px 28px #000b;max-width:calc(100vw - 16px)}
#tip-mini-menu button{min-height:40px;padding:6px 10px;border:0;border-radius:9px;background:#1b2c57;white-space:nowrap;font-size:13px}
#tip-mini-menu button:hover,#tip-mini-menu button:focus-visible{background:#3155aa}
.tip-marker{margin-top:6px;font-size:11px;color:#f2d58c}
.bubble{user-select:text;-webkit-user-select:text}
.reply-quote{display:flex;flex-direction:column;gap:2px;width:100%;min-width:0;box-sizing:border-box;text-align:left;padding:5px 8px;margin:0 0 7px;border:0;border-left:3px solid #83aaff;border-radius:5px;background:#ffffff12;color:inherit;font-size:12px;line-height:1.3}
.reply-quote b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.reply-quote span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.85}
.reply-bar{display:flex;align-items:center;gap:8px;margin-bottom:8px}
.reply-bar .reply-quote{flex:1;margin:0;background:#111d3e}
#btn-cancel-reply{width:38px;height:38px;flex:none;border:0;border-radius:50%;background:transparent;color:#b3c0df;font-size:16px}
.reply-highlight{animation:reply-highlight 1.8s ease}
@keyframes reply-highlight{0%,40%{outline:2px solid #9dc0ff;box-shadow:0 0 18px #83aaffaa;background-color:#35549b}100%{outline:2px solid transparent;box-shadow:none}}
#copy-toast{position:fixed;z-index:160;bottom:100px;left:50%;transform:translateX(-50%);padding:9px 16px;border-radius:10px;background:#17284f;border:1px solid #4663a5;font-size:13px}
#payment-dialog .label-field{display:block;margin:12px 0 5px;font-size:13px}
#payment-dialog .input{width:100%}
.pay-amount{font-size:28px;font-weight:700;text-align:center;margin:18px 0}
.pay-details{display:flex;flex-direction:column;gap:10px;margin:12px 0;font-size:13px}
.pay-details>div{display:flex;justify-content:space-between;gap:12px;border-bottom:1px solid #293d6b;padding-bottom:8px}
.pay-details b{text-align:right;overflow-wrap:anywhere;min-width:0}
.pay-details b .mono{display:block;font-weight:400;font-size:11px;margin-top:3px}
.pay-blackhole{background:#57151f;border:2px solid #ff5367;color:#fff;padding:12px;border-radius:10px;margin:12px 0;line-height:1.4;font-size:14px}
.pay-blackhole label{display:flex;align-items:center;gap:8px;margin-top:10px;font-weight:600}
.pay-blackhole input{width:20px;height:20px;flex:none}
.pay-buttons{display:flex;gap:8px;margin-top:16px}.pay-buttons .btn{flex:1;width:auto}
.pay-hash{margin-top:12px;font-size:12px;overflow-wrap:anywhere}
.pay-match{display:flex;flex-direction:column;align-items:flex-start;width:100%;padding:9px;margin-top:4px;background:#111d3e;border:1px solid #293d6b;border-radius:8px;text-align:left;overflow-wrap:anywhere}
.payment-notice{align-self:center;max-width:92%;padding:9px 12px;margin:4px 0;border:1px solid #36518c;border-radius:12px;background:#101d3d;color:#f2d58c;font-size:13px;line-height:1.4;text-align:center;overflow-wrap:anywhere}
.payment-notice-meta{display:flex;justify-content:center;gap:10px;margin-top:5px;font-size:11px;color:#8493b8}
.payment-notice-meta a{color:#a5c0ff}
.chathead>[data-live=chat-peer]{flex:1;overflow-wrap:anywhere}
.chathead:has(>.hide-chat[data-pay-open]){flex-wrap:wrap;gap:6px 8px}
.chathead:has(>.hide-chat[data-pay-open])>[data-live=chat-peer]{flex:1 1 calc(100% - 110px)}
.chathead:has(>.hide-chat[data-pay-open])>.hide-chat{flex:1 1 auto;min-height:32px;padding:4px 6px}
.copy-address{display:inline-flex;align-items:center;gap:4px;max-width:100%;vertical-align:middle;cursor:pointer;border-radius:4px}
.copy-address svg{flex:none;width:13px;height:13px;color:#a5c0ff}
.copy-address:hover,.copy-address:focus-visible{color:#fff;text-decoration:underline}
.group-plus{width:40px;height:44px;min-height:44px;flex:none;padding:0;border-radius:50%}
#group-plus-menu{position:fixed;z-index:150;padding:5px;border:1px solid #3b528c;border-radius:14px;background:#101c3bfa;box-shadow:0 4px 16px #0008}
#group-plus-menu button{min-height:40px;padding:6px 16px;border:0;border-radius:9px;background:#1b2c57;white-space:nowrap}
#tip-mini-menu{flex-wrap:wrap;justify-content:center}
.bubble.poll-bubble{width:330px}
.poll-question{font-weight:600;font-size:15px;overflow-wrap:anywhere}
.poll-kind{margin:2px 0 9px}
.poll-option{display:block;width:100%;text-align:left;margin:6px 0;padding:8px 10px;border:1px solid #ffffff25;border-radius:10px;background:#060c2088;color:#e5ecff;font-size:13px}
.poll-option.selected{border-color:#70e8b2}
.poll-option:disabled{cursor:default;opacity:.9}
.poll-option-line{display:flex;justify-content:space-between;gap:8px;margin-bottom:6px;overflow-wrap:anywhere}
.poll-option-line>span:last-child{white-space:nowrap;color:#b3c0df}
.poll-bar{display:block;height:6px;border-radius:4px;background:#ffffff20;overflow:hidden}
.poll-bar>span{display:block;height:100%;background:linear-gradient(90deg,#4d91ff,#9476ff);border-radius:4px}
.poll-footer{display:flex;justify-content:space-between;flex-wrap:wrap;gap:5px;margin-top:9px;font-size:11px;color:#d2defa}
.poll-voters{margin-top:7px;font-size:12px;color:#c3d2f5;overflow-wrap:anywhere}
.poll-voters summary{cursor:pointer;color:#b5cbff}
.poll-submit{min-height:34px;padding:6px 10px;font-size:12px;margin-top:8px}
.poll-progress{margin-top:8px;font-size:12px}
.poll-error{color:#ffb4b4;margin-top:7px}
.poll-edit-option{display:flex;gap:6px;margin-bottom:6px}
#poll-dialog{z-index:200}
.message-link{color:#b9d2ff;text-decoration:underline;overflow-wrap:anywhere;cursor:pointer}
#copy-toast{z-index:300}
#link-confirm{z-index:210}#link-confirm .link-domain{margin-top:12px;font-size:14px}
#link-confirm h3,#link-confirm .link-domain,#link-confirm .link-full-url{overflow-wrap:anywhere}
#link-confirm .link-full-url{font-size:13px;line-height:1.5;margin-top:12px;color:#dfe8ff;user-select:text;-webkit-user-select:text}
#link-confirm a.btn{text-decoration:none}
.mention{color:#c9dcff;background:#638fff40;border-radius:5px;padding:0 3px;font-weight:600;cursor:pointer;overflow-wrap:anywhere}
.mention-me{color:#fff0b3;background:#ffd16633}
.bubble.mentioned-me{border-color:#ffd166;box-shadow:0 0 0 1px #ffd16666}
.badge.mention-badge{background:#a97816;flex:none}
#mention-menu{position:fixed;z-index:180;max-height:240px;overflow-y:auto;padding:5px;border:1px solid #3b528c;border-radius:12px;background:#101c3bfa;box-shadow:0 4px 16px #0008}
#mention-menu button{display:flex;align-items:center;gap:8px;width:100%;min-height:44px;padding:6px 8px;border:0;border-radius:8px;background:transparent;text-align:left;font-size:13px}
#mention-menu button[aria-selected=true],#mention-menu button:hover{background:#3155aa66}
#mention-menu .mention-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#mention-menu .mono{flex:none;font-size:11px}
#payment-dialog .action-spinner{margin-right:6px}
html body input,html body textarea,html body select{font-size:16px!important}
.nav a.navbtn{text-decoration:none}
.message-translation{margin-top:6px;font-size:13px;line-height:1.4}
.message-translation .translation-label{border-top:1px solid #293d6b;padding-top:6px;color:#9bbcff;font-size:11px;margin-bottom:3px}
.message-translation .translation-text{white-space:pre-wrap;overflow-wrap:anywhere;margin-bottom:4px;color:#fff}
.message-translation .translation-status{color:#b3c0df;font-size:12px}
.message-translation progress{display:block;width:100%;min-width:120px;height:6px;margin-top:5px;accent-color:#638fff}
.translate-link{display:inline-block;background:none;border:0;padding:4px 0;color:#a5c0ff;font:inherit;font-size:12px;text-decoration:underline;text-underline-offset:2px;cursor:pointer;touch-action:manipulation}
`;

bundle = (await minify(bundle, { compress: { passes: 3 }, mangle: true, format: { comments: false } })).code;
const appVersion = (await import('node:crypto')).createHash('sha256').update(bundle).update(css).digest('hex').slice(0, 16);
const html = '<!doctype html><html lang="en"><head><meta name="orbit-version" content="' + appVersion + '"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover"><meta name="theme-color" content="#060a18"><title>Orbit Chat · '+(mainnet ? 'Xahau Mainnet':'Xahau Testnet')+'</title><style>' + css.replace(/\n/g, '') + '</style></head><body><div id="app"></div><script>' + bundle + '</script></body></html>';

const outputDir = mainnet ? '/workspace/lex125-msg/mvp/pwa/mainnet/' : '/workspace/lex125-msg/mvp/pwa/';
fs.mkdirSync(outputDir, { recursive: true });
fs.writeFileSync(outputDir + 'index.html', html);
const gz = zlib.gzipSync(Buffer.from(html), { level: 9 });
const b64 = gz.toString('base64');
console.log(JSON.stringify({
  htmlBytes: Buffer.byteLength(html),
  gzBytes: gz.length,
  b64Bytes: b64.length,
  chunks: Math.ceil(b64.length / 4040),
}));
