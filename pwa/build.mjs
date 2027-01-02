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

const css = `:root{--app-background:radial-gradient(ellipse at 50% 12%,var(--page-top) 0%,var(--page) 62%,var(--outer) 100%);--fg-dfe8ff:#dfe8ff;--outer:#02040a;--qr-bg:#fff;--page-top:#14224a;--page:#060a18;--bg-638fff:#638fff;--fg-ffd166:#ffd166;--fg-a5c0ff:#a5c0ff;--fg-b3c0df:#b3c0df;--border-36518c:#36518c;--border-a5c0ff:#a5c0ff;--fg-8fb4ff:#8fb4ff;--fg-8493b8:#8493b8;--border-3b5ba5:#3b5ba5;--glow-b:#3a7bff30;--glow-a:#3a7bff25;--border-9b6bff66:#9b6bff66;--fg-dceaff:#dceaff;--hero-glow:#4d8dff;--heading:#fff;--fg-8a98bb:#8a98bb;--card:#0b1430dd;--border-23345f:#23345f;--primary-border:#638fff;--primary-a:#326de0;--primary-b:#6c54d9;--secondary:#0d1838;--border-2e4274:#2e4274;--fg-dce6ff:#dce6ff;--danger:#b91c1c;--border-ff5a5a:#ff5a5a;--xaman:#5637d8;--xaman-border:#9b85ff;--fg-7180a5:#7180a5;--bg-23345f:#23345f;--input-border:#2c3e6b;--input:#060c20dd;--fg-e8efff:#e8efff;--border-5b8cff:#5b8cff;--fg-8595b9:#8595b9;--border-2fd28a:#2fd28a;--success-bg:#0f2a1e;--fg-5ff0a8:#5ff0a8;--warn-bg:#302414;--border-b88a38:#b88a38;--fg-a4b0ce:#a4b0ce;--fg-8d9bbd:#8d9bbd;--border-1a2850:#1a2850;--border-8fb4ff:#8fb4ff;--selected:#1c3c7c;--border-35519a:#35519a;--bg-0e1c42:#0e1c42;--avatar-a:#254c9b;--avatar-b:#17264f;--border-466cba:#466cba;--fg-e8f0ff:#e8f0ff;--card-soft:#0b1430cc;--border-638fff:#638fff;--shadow-0008:#0008;--hover:#3155aa;--bg-3155aa55:#3155aa55;--fg-edf2ff:#edf2ff;--fg-8290b3:#8290b3;--fg-9aa7c6:#9aa7c6;--border-223157:#223157;--bar:#060b1cf2;--fg-7d8bb0:#7d8bb0;--fg-9bbcff:#9bbcff;--border-ffffff25:#ffffff25;--fg-aab:#aab;--border-ffffff20:#ffffff20;--border-ffffff15:#ffffff15;--header:#080f25b8;--fg-a5bfff:#a5bfff;--fg-8391b5:#8391b5;--bg-101c3a:#101c3a;--border-2c4278:#2c4278;--fg-c5d4f5:#c5d4f5;--bg-172445:#172445;--fg-99a8ca:#99a8ca;--incoming:#111d3ef2;--border-293d6b:#293d6b;--fg-e5ecff:#e5ecff;--out-a:#23499d;--out-b:#3d397f;--out-border:#5275cf;--fg-9eb0d6:#9eb0d6;--fg-70e8b2:#70e8b2;--bg-050a1c:#050a1c;--border-2d4070:#2d4070;--fg-7ff4ba:#7ff4ba;--error-bg:#2d1215;--border-d94c4c:#d94c4c;--fg-ffa3a3:#ffa3a3;--scrim:#02040acc;--modal:#0b1430;--badge:#3a7bff;--fg-f3d99b:#f3d99b;--bg-d6ad4726:#d6ad4726;--border-d6ad4755:#d6ad4755;--fg-9fe0d0:#9fe0d0;--bg-48bda226:#48bda226;--border-48bda255:#48bda255;--shadow-0009:#0009;--success-toast:#103d30;--error-toast:#4b1821;--bg-192c5c:#192c5c;--border-35569c:#35569c;--fg-7e8eb4:#7e8eb4;--border-3d5ea8:#3d5ea8;--fg-b8c7ea:#b8c7ea;--tab-active:#2d56bd;--fg-a5b6dd:#a5b6dd;--bg-1b2b55:#1b2b55;--border-3b528c:#3b528c;--bg-101c3bfa:#101c3bfa;--shadow-000b:#000b;--bg-1b2c57:#1b2c57;--fg-f2d58c:#f2d58c;--border-83aaff:#83aaff;--bg-ffffff12:#ffffff12;--bg-111d3e:#111d3e;--border-9dc0ff:#9dc0ff;--shadow-83aaffaa:#83aaffaa;--highlight:#35549b;--bg-17284f:#17284f;--border-4663a5:#4663a5;--blackhole:#57151f;--border-ff5367:#ff5367;--bg-101d3d:#101d3d;--poll:#060c2088;--border-70e8b2:#70e8b2;--bg-4d91ff:#4d91ff;--bg-9476ff:#9476ff;--fg-d2defa:#d2defa;--fg-c3d2f5:#c3d2f5;--fg-b5cbff:#b5cbff;--fg-ffb4b4:#ffb4b4;--fg-b9d2ff:#b9d2ff;--fg-c9dcff:#c9dcff;--bg-638fff40:#638fff40;--fg-fff0b3:#fff0b3;--bg-ffd16633:#ffd16633;--border-ffd166:#ffd166;--shadow-ffd16666:#ffd16666;--bg-a97816:#a97816;--bg-3155aa66:#3155aa66;--border-8fb0ff:#8fb0ff;--update:#3158cc;--border-26365e:#26365e;--fg-ff8a8a:#ff8a8a;--border-5b2323:#5b2323;--fg-86efac:#86efac;--qr-fg:#000}
html[data-theme=light]{--app-background:#f5f6f8;--fg-dfe8ff:#171a21;--outer:#e8eaed;--page-top:#f5f6f8;--page:#f5f6f8;--bg-638fff:#254db1;--fg-ffd166:#6a4d0c;--fg-a5c0ff:#2454a4;--fg-b3c0df:#414958;--border-36518c:#9aa5b5;--border-a5c0ff:#245bc5;--fg-8fb4ff:#2454a4;--fg-8493b8:#4b5363;--border-3b5ba5:#9aa5b5;--glow-b:transparent;--glow-a:transparent;--border-9b6bff66:#8b8f9811;--fg-dceaff:#171a21;--hero-glow:transparent;--heading:#111318;--fg-8a98bb:#4b5363;--card:#fff;--border-23345f:#cdd2da;--primary-border:#245bc5;--primary-a:#245bc5;--primary-b:#4f46b8;--secondary:#fff;--border-2e4274:#cdd2da;--fg-dce6ff:#171a21;--border-ff5a5a:#a63030;--xaman-border:#5637d8;--fg-7180a5:#4b5363;--bg-23345f:#edf0f4;--input-border:#737d8c;--input:#fff;--fg-e8efff:#171a21;--border-5b8cff:#245bc5;--fg-8595b9:#4b5363;--border-2fd28a:#30a672;--success-bg:#e8f6ee;--fg-5ff0a8:#0c6a3b;--warn-bg:#fff5dc;--border-b88a38:#a67c30;--fg-a4b0ce:#414958;--fg-8d9bbd:#4b5363;--border-1a2850:#cdd2da;--border-8fb4ff:#245bc5;--selected:#dce8fc;--border-35519a:#9aa5b5;--bg-0e1c42:#edf0f4;--avatar-a:#dce7fa;--avatar-b:#cbd9f2;--border-466cba:#9aa5b5;--fg-e8f0ff:#171a21;--card-soft:#fff;--border-638fff:#245bc5;--shadow-0008:#11131830;--hover:#e5edfb;--bg-3155aa55:#2e57b855;--fg-edf2ff:#171a21;--fg-8290b3:#4b5363;--fg-9aa7c6:#4b5363;--border-223157:#cdd2da;--bar:#fff;--fg-7d8bb0:#4b5363;--fg-9bbcff:#2454a4;--border-ffffff25:#11131825;--fg-aab:#4b5363;--border-ffffff20:#11131820;--border-ffffff15:#11131815;--header:#fff;--fg-a5bfff:#2454a4;--fg-8391b5:#4b5363;--bg-101c3a:#edf0f4;--border-2c4278:#cdd2da;--fg-c5d4f5:#414958;--bg-172445:#edf0f4;--fg-99a8ca:#4b5363;--incoming:#fff;--border-293d6b:#cdd2da;--fg-e5ecff:#171a21;--out-a:#dce9ff;--out-b:#e5e2ff;--out-border:#a8c1ed;--fg-9eb0d6:#414958;--fg-70e8b2:#0c6a3f;--bg-050a1c:#edf0f4;--border-2d4070:#cdd2da;--fg-7ff4ba:#0c6a3b;--error-bg:#fdecec;--border-d94c4c:#a63030;--fg-ffa3a3:#6a0c0c;--scrim:#11131880;--modal:#fff;--badge:#245bc5;--fg-f3d99b:#6a4e0c;--bg-d6ad4726:#ca9c2b28;--border-d6ad4755:#a68430b4;--fg-9fe0d0:#0c6a52;--bg-48bda226:#2bcaa528;--border-48bda255:#30a68bb4;--shadow-0009:#11131836;--success-toast:#dcf2e5;--error-toast:#fce2e2;--bg-192c5c:#edf0f4;--border-35569c:#9aa5b5;--fg-7e8eb4:#4b5363;--border-3d5ea8:#9aa5b5;--fg-b8c7ea:#414958;--tab-active:#245bc5;--fg-a5b6dd:#414958;--bg-1b2b55:#edf0f4;--border-3b528c:#9aa5b5;--bg-101c3bfa:#2e54b864;--shadow-000b:#11131841;--bg-1b2c57:#edf0f4;--fg-f2d58c:#6a4f0c;--border-83aaff:#245bc5;--bg-ffffff12:#11131812;--bg-111d3e:#edf0f4;--border-9dc0ff:#245bc5;--shadow-83aaffaa:#2255c364;--highlight:#fff0b3;--bg-17284f:#edf0f4;--border-4663a5:#9aa5b5;--blackhole:#fde8eb;--border-ff5367:#a6303e;--bg-101d3d:#edf0f4;--poll:#f3f4f6;--border-70e8b2:#30a671;--bg-4d91ff:#255bb1;--bg-9476ff:#4425b1;--fg-d2defa:#171a21;--fg-c3d2f5:#414958;--fg-b5cbff:#2454a4;--fg-ffb4b4:#6a0c0c;--fg-b9d2ff:#2454a4;--fg-c9dcff:#2454a4;--bg-638fff40:#2e55b840;--fg-fff0b3:#6a570c;--bg-ffd16633:#ca9a2b28;--border-ffd166:#a68330;--shadow-ffd16666:#c3932264;--bg-a97816:#e5eaf2;--bg-3155aa66:#2e57b864;--border-8fb0ff:#245bc5;--update:#245bc5;--border-26365e:#cdd2da;--fg-ff8a8a:#6a0c0c;--border-5b2323:#a63030;--fg-86efac:#0c6a2e}
html[data-theme=dark]{--app-background:#181818;--fg-dfe8ff:#f0f0f0;--outer:#111;--page-top:#181818;--page:#181818;--bg-638fff:#b8b8b8;--fg-ffd166:#e7cc8d;--fg-a5c0ff:#ccc;--fg-b3c0df:#bdbdbd;--border-36518c:#666;--border-a5c0ff:#8a8a8a;--fg-8fb4ff:#ccc;--fg-8493b8:#bdbdbd;--border-3b5ba5:#666;--glow-b:transparent;--glow-a:transparent;--border-9b6bff66:#ccc6;--fg-dceaff:#f0f0f0;--hero-glow:transparent;--fg-8a98bb:#bdbdbd;--card:#202020;--border-23345f:#454545;--primary-border:#686868;--primary-a:#454545;--primary-b:#454545;--secondary:#2b2b2b;--border-2e4274:#454545;--fg-dce6ff:#f0f0f0;--danger:#a82828;--xaman:#484848;--xaman-border:#686868;--fg-7180a5:#bdbdbd;--bg-23345f:#373737;--input-border:#777;--input:#121212;--fg-e8efff:#f0f0f0;--border-5b8cff:#8a8a8a;--fg-8595b9:#bdbdbd;--success-bg:#183c2c;--fg-5ff0a8:#8de7ba;--warn-bg:#40331b;--fg-a4b0ce:#bdbdbd;--fg-8d9bbd:#bdbdbd;--border-1a2850:#454545;--border-8fb4ff:#8a8a8a;--selected:#404040;--border-35519a:#666;--bg-0e1c42:#323232;--avatar-a:#3b3b3b;--avatar-b:#303030;--border-466cba:#666;--fg-e8f0ff:#f0f0f0;--card-soft:#202020;--border-638fff:#8a8a8a;--hover:#3d3d3d;--bg-3155aa55:#cccccc50;--fg-edf2ff:#f0f0f0;--fg-8290b3:#bdbdbd;--fg-9aa7c6:#bdbdbd;--border-223157:#454545;--bar:#1d1d1d;--fg-7d8bb0:#bdbdbd;--fg-9bbcff:#ccc;--fg-aab:#bdbdbd;--header:#1d1d1d;--fg-a5bfff:#ccc;--fg-8391b5:#bdbdbd;--bg-101c3a:#313131;--border-2c4278:#454545;--fg-c5d4f5:#bdbdbd;--bg-172445:#333;--fg-99a8ca:#bdbdbd;--incoming:#242424;--border-293d6b:#454545;--fg-e5ecff:#f0f0f0;--out-a:#333;--out-b:#333;--out-border:#555;--fg-9eb0d6:#bdbdbd;--fg-70e8b2:#8de7bf;--bg-050a1c:#2c2c2c;--border-2d4070:#454545;--fg-7ff4ba:#8de7bb;--error-bg:#462124;--fg-ffa3a3:#efb3b3;--scrim:#000c;--modal:#222;--badge:#4b4b4b;--fg-f3d99b:#ebd6a3;--fg-9fe0d0:#96e9d4;--success-toast:#1d4935;--error-toast:#52272c;--bg-192c5c:#363636;--border-35569c:#666;--fg-7e8eb4:#bdbdbd;--border-3d5ea8:#666;--fg-b8c7ea:#bdbdbd;--tab-active:#4b4b4b;--fg-a5b6dd:#bdbdbd;--bg-1b2b55:#353535;--border-3b528c:#666;--bg-101c3bfa:#cccccc50;--bg-1b2c57:#353535;--fg-f2d58c:#e9d195;--border-83aaff:#8a8a8a;--bg-111d3e:#313131;--border-9dc0ff:#8a8a8a;--shadow-83aaffaa:#b2b2b2aa;--highlight:#454545;--bg-17284f:#343434;--border-4663a5:#666;--blackhole:#51252a;--bg-101d3d:#313131;--poll:#303030;--bg-4d91ff:#b8b8b8;--bg-9476ff:#b8b8b8;--fg-d2defa:#f0f0f0;--fg-c3d2f5:#bdbdbd;--fg-b5cbff:#ccc;--fg-ffb4b4:#f2c1c1;--fg-b9d2ff:#ccc;--fg-c9dcff:#ccc;--bg-638fff40:#cccccc40;--fg-fff0b3:#f2e8c0;--shadow-ffd16666:#b2b2b266;--bg-a97816:#3e3e3e;--bg-3155aa66:#cccccc50;--border-8fb0ff:#8a8a8a;--update:#454545;--border-26365e:#454545;--fg-ff8a8a:#eb9e9e;--fg-86efac:#8ee7ae}
*{box-sizing:border-box;margin:0;padding:0}
html,body{font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:var(--fg-dfe8ff);background:var(--outer);min-height:100vh}
body{touch-action:manipulation}
svg{width:18px;height:18px;flex:none;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
svg.qr{width:168px;height:168px;stroke:none;border-radius:10px;background:var(--qr-bg);display:block;margin:8px auto}
button,input,a{font:inherit;color:inherit}
button{cursor:pointer}
#app{display:flex;justify-content:center;min-height:100vh;background:var(--outer)}
.phone{position:relative;width:100%;max-width:420px;min-height:100vh;height:100vh;overflow:hidden;background:var(--app-background);display:flex;flex-direction:column;isolation:isolate}
.btn.newchat-btn{width:auto;flex:none;min-height:38px;padding:8px 12px;font-size:13px;white-space:nowrap}
.top-title{flex:1;min-width:0}.top-title .brand{white-space:nowrap;letter-spacing:1.5px;font-size:15px}
.wallet-content{overflow-y:auto}.wallet-content>*{flex:none}
.toggle{display:flex;justify-content:space-between;align-items:center;gap:10px;margin:14px 0 8px;font-size:14px;font-weight:600;cursor:pointer}
.toggle input{width:20px;height:20px;accent-color:var(--bg-638fff);flex:none}
.history-card p{line-height:1.45;margin-top:6px}.warn-text{color:var(--fg-ffd166)}
.history-card .btn{font-size:13px;padding:9px 6px;min-height:42px}
.help-link{background:none;border:0;color:var(--fg-a5c0ff);font-size:13px;text-decoration:underline;padding:8px 0;white-space:nowrap}
.help h3{font-size:14px;margin:16px 0 5px}.help p{font-size:13px;line-height:1.5;color:var(--fg-b3c0df)}
.bubble.unavailable{opacity:.75;font-style:italic}
.label-field{display:block;font-size:12px;color:var(--fg-a5c0ff);margin:14px 0 7px}
.loading{display:inline-flex;align-items:center;gap:6px;text-transform:none;letter-spacing:0}
.spinner{display:inline-block;width:12px;height:12px;border:2px solid var(--border-36518c);border-top-color:var(--border-a5c0ff);border-radius:50%;animation:spin .7s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
#search-results{max-height:42vh;overflow-y:auto;flex:none}
#search-results:not(:empty){margin-bottom:4px}
.content{padding:16px 18px 18px;display:flex;flex:1;min-height:0;flex-direction:column}
.scroll{flex:1;min-height:0;overflow-y:auto;padding-bottom:10px}
.spacer{flex:1;min-height:8px}
.brand{text-align:center;font-size:15px;letter-spacing:4px;text-transform:uppercase;color:var(--fg-8fb4ff);font-weight:600;margin-top:6px}
.sub{text-align:center;font-size:12px;color:var(--fg-8493b8);margin-top:4px}
.hero{width:136px;height:136px;margin:14px auto 12px;position:relative;display:flex;align-items:center;justify-content:center;border-radius:50%;border:1px solid var(--border-3b5ba5);box-shadow:0 0 32px var(--glow-b),inset 0 0 28px var(--glow-a)}
.hero:before,.hero:after{content:"";position:absolute;border-radius:50%;border:1px solid var(--border-9b6bff66)}
.hero svg{position:relative;z-index:1;width:48px;height:48px;color:var(--fg-dceaff);stroke-width:1.3;filter:drop-shadow(0 0 10px var(--hero-glow))}
h1{font-size:24px;line-height:1.2;font-weight:300;color:var(--heading);letter-spacing:-.3px}
h3{font-size:17px;font-weight:600;color:var(--heading)}
.center{text-align:center}.muted{color:var(--fg-8a98bb)}.small{font-size:12px}.mono{font-family:ui-monospace,Menlo,monospace;font-size:12px}
.card{background:var(--card);border:1px solid var(--border-23345f);border-radius:14px;padding:12px 14px}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:46px;padding:11px 14px;border-radius:12px;border:1px solid var(--primary-border);background:linear-gradient(110deg,var(--primary-a),var(--primary-b));color:var(--qr-bg);font-size:15px;font-weight:600}
.btn:disabled{opacity:.5}
.secondary{background:var(--secondary);border-color:var(--border-2e4274);color:var(--fg-dce6ff)}
.key{background:var(--danger);border:1px solid var(--border-ff5a5a);color:var(--qr-bg)}
.xaman{background:var(--xaman);border-color:var(--xaman-border)}
.hint{font-size:11.5px;color:var(--fg-8a98bb);text-align:center;margin-top:6px}
.or{display:flex;align-items:center;gap:12px;color:var(--fg-7180a5);font-size:11px;margin:11px 0;text-transform:uppercase;letter-spacing:1px}
.or:before,.or:after{content:"";height:1px;background:var(--bg-23345f);flex:1}
.input{width:100%;border:1px solid var(--input-border);background:var(--input);border-radius:11px;padding:0 12px;height:44px;color:var(--fg-e8efff);font-size:16px;outline:none}
.input:focus{border-color:var(--border-5b8cff)}
.searchbox{display:flex;align-items:center;gap:8px;border:1px solid var(--input-border);background:var(--input);border-radius:11px;padding:0 12px;height:42px;color:var(--fg-8595b9)}
.searchbox input{border:0;background:none;flex:1;color:var(--fg-e8efff);font-size:16px;outline:none}
.pill{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--border-2fd28a);background:var(--success-bg);color:var(--fg-5ff0a8);font-size:11px;padding:5px 10px;border-radius:20px}
.warn{background:var(--warn-bg);border-color:var(--border-b88a38);color:var(--fg-ffd166)}
.save{display:flex;gap:10px;align-items:center;justify-content:space-between;background:var(--card);border:1px solid var(--border-23345f);border-radius:13px;padding:10px 12px}
.save .txt{font-size:11.5px;line-height:1.4;color:var(--fg-a4b0ce)}
.save .btn{width:auto;min-height:36px;padding:8px 10px;font-size:12px;white-space:nowrap;border-radius:8px;gap:5px}
.note{font-size:11.5px;line-height:1.5;color:var(--fg-8d9bbd);text-align:center}
.row{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12.5px;padding:8px 0;border-bottom:1px solid var(--border-1a2850)}
.row:last-child{border:0}.row .k{color:var(--fg-8a98bb)}
.top{display:flex;justify-content:space-between;align-items:center;gap:10px}
.user-avatar{overflow:hidden}.user-avatar img{width:100%;height:100%;object-fit:cover}.user-avatar svg{width:100%;height:100%;fill:none;stroke:none}
.avatar.avatar-sm{width:26px;height:26px;display:inline-flex}.person-label{display:inline-flex;align-items:center;gap:7px;min-width:0;overflow-wrap:anywhere}
.avatar-modes{display:grid;grid-template-columns:repeat(4,1fr);gap:5px}.avatar-modes .btn{padding:6px 2px;font-size:11px;min-height:36px}
.avatar-modes .selected,.avatar-nft.selected{border-color:var(--border-8fb4ff);background:var(--selected);outline:1px solid var(--border-8fb4ff)}
.avatar-nfts{display:grid;grid-template-columns:repeat(3,1fr);gap:7px}.avatar-nft{min-width:0;padding:5px;border:1px solid var(--border-35519a);border-radius:10px;background:var(--bg-0e1c42);color:var(--fg-dfe8ff);display:flex;flex-direction:column;gap:4px}
.avatar-nft img,.avatar-nft-empty{width:100%;aspect-ratio:1;object-fit:cover;border-radius:6px}.avatar-nft-empty{display:flex;align-items:center;justify-content:center;font-size:10px;color:var(--fg-8fb4ff);text-align:center}
.avatar-nft-name{width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10px}
.avatar{width:42px;height:42px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-weight:600;font-size:15px;flex:none;background:linear-gradient(145deg,var(--avatar-a),var(--avatar-b));border:1px solid var(--border-466cba);color:var(--fg-e8f0ff)}
.me{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:12px 0;padding:10px 12px;border:1px solid var(--border-23345f);background:var(--card-soft);border-radius:12px}
.keybtn{background:var(--danger);border:1px solid var(--border-ff5a5a);border-radius:7px;padding:6px 9px;color:var(--qr-bg);font-size:11.5px;font-weight:600;display:flex;align-items:center;gap:4px}
.keybtn svg{width:13px;height:13px}
.section{display:flex;justify-content:space-between;align-items:center;font-size:11px;letter-spacing:1.3px;text-transform:uppercase;color:var(--fg-8fb4ff);margin:14px 0 8px;font-weight:600}
.section .link{letter-spacing:0;text-transform:none;color:var(--fg-8fb4ff);font-weight:500;cursor:pointer}
.chat{display:flex;align-items:center;gap:11px;padding:11px;background:var(--card-soft);border:1px solid var(--border-23345f);border-radius:14px;margin-bottom:8px;cursor:pointer}
#chat-pin-menu{position:fixed;z-index:9000;min-width:140px;padding:5px;border:1px solid var(--border-638fff);border-radius:10px;background:var(--secondary);box-shadow:0 4px 16px var(--shadow-0008)}
#chat-pin-menu button{display:block;width:100%;min-height:40px;padding:8px 14px;border:0;border-radius:6px;background:transparent;color:var(--fg-dfe8ff);text-align:left;font-size:14px;cursor:pointer}
#chat-pin-menu button:hover,#chat-pin-menu button:focus-visible{background:var(--hover)}
.chat .pin-chat{min-width:34px;width:34px;padding:4px;opacity:.65}
.chat .pin-chat[aria-pressed=true]{opacity:1;background:var(--bg-3155aa55);border-color:var(--border-638fff)}
.chat .pin-marker{flex:none}
#conversation-results .chat{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
@media(max-width:360px){#conversation-results .chat{gap:6px;padding:8px}}
.chatbody{min-width:0;flex:1}.line{display:flex;align-items:center;gap:5px}
.name{font-size:14px;font-weight:600;color:var(--fg-edf2ff);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lock{width:13px;height:13px;color:var(--fg-8fb4ff)}
.time{margin-left:auto;font-size:10.5px;color:var(--fg-8290b3);white-space:nowrap}
.preview{font-size:12px;color:var(--fg-9aa7c6);margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.nav{margin-top:auto;height:66px;flex:none;border-top:1px solid var(--border-223157);background:var(--bar);display:flex;align-items:center;justify-content:space-around}
.navbtn{background:none;border:0;display:flex;flex-direction:column;align-items:center;gap:3px;font-size:10.5px;color:var(--fg-7d8bb0);padding:6px 14px}
.navbtn.active{color:var(--fg-9bbcff)}
.hide-chat{flex:none;min-width:44px;min-height:40px;border:1px solid var(--border-ffffff25);border-radius:8px;background:transparent;color:var(--fg-aab);font-size:12px;padding:6px 8px;cursor:pointer}.hidden-toggle{margin:12px 0;min-height:42px}
.emoji-btn,.emoji-tabs button,.emoji-grid button,.emoji-recent button{flex:none;border:0;background:transparent;color:inherit;font-size:21px;cursor:pointer;border-radius:8px;min-width:32px;min-height:36px;padding:2px}
#emoji-panel:not(:empty){border-top:1px solid var(--border-ffffff20);padding:4px 0 6px}
.emoji-tabs,.emoji-recent{display:flex;gap:2px;align-items:center;overflow-x:auto}
.emoji-tabs{justify-content:space-around}.emoji-tabs button[aria-pressed=true]{background:var(--border-ffffff20)}
.emoji-recent{border-bottom:1px solid var(--border-ffffff15)}.emoji-recent span{margin-right:4px}
.emoji-grid{display:grid;grid-template-columns:repeat(8,1fr);max-height:132px;overflow-y:auto}.emoji-grid button{min-width:0}
.chathead{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid var(--border-223157);background:var(--header)}
.chathead .avatar{width:38px;height:38px}.back{background:none;border:0;display:flex;color:var(--fg-a5bfff);padding:4px}
.messages{flex:1;min-height:0;overflow-y:auto;padding:12px 14px;display:flex;flex-direction:column;gap:10px}
.day{text-align:center;color:var(--fg-8391b5);font-size:12px;margin:12px 8px;line-height:1.5}
.day-sep{display:flex;justify-content:center;margin:12px 8px}
.pinned-banner:not(:empty){display:flex;align-items:center;gap:6px;padding:6px 10px;background:var(--bg-101c3a);border-bottom:1px solid var(--border-2c4278);flex:none}
.pinned-open{flex:1;min-width:0;display:flex;align-items:center;gap:8px;background:none;border:0;border-left:3px solid var(--border-8fb4ff);color:var(--fg-dfe8ff);text-align:left;padding:3px 8px;cursor:pointer}
.pinned-text{display:flex;flex-direction:column;min-width:0;font-size:12px}.pinned-text b{color:var(--fg-8fb4ff)}.pinned-text span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pinned-next{flex:none;background:none;border:1px solid var(--border-2c4278);border-radius:8px;color:var(--fg-c5d4f5);padding:6px 8px;cursor:pointer}
.day-sep span{background:var(--bg-172445);color:var(--fg-c5d4f5);border:1px solid var(--border-2c4278);border-radius:999px;padding:3px 12px;font-size:12px;line-height:1.4}
.info{display:flex;gap:8px;align-items:flex-start;padding:9px 11px;border:1px solid var(--border-23345f);background:var(--card-soft);border-radius:12px;font-size:11px;line-height:1.45;color:var(--fg-99a8ca)}
.info svg{width:15px;height:15px;color:var(--fg-8fb4ff);margin-top:1px}
.bubble{max-width:85%;padding:10px 12px 8px;border-radius:15px 15px 15px 4px;background:var(--incoming);border:1px solid var(--border-293d6b);font-size:14px;line-height:1.42;align-self:flex-start;color:var(--fg-e5ecff);word-break:break-word}
.bubble.out{align-self:flex-end;background:linear-gradient(135deg,var(--out-a),var(--out-b));border-color:var(--out-border);border-radius:15px 15px 4px 15px}
.meta{display:flex;align-items:center;justify-content:flex-end;gap:7px;margin-top:6px;font-size:10px;color:var(--fg-9eb0d6);white-space:nowrap}
.meta .ok{color:var(--fg-70e8b2)}
.composer{padding:10px 14px 16px;border-top:1px solid var(--border-223157);background:var(--bar)}
.compose{display:flex;gap:8px}.msg-in{flex:1;height:44px;border-radius:22px}.send{width:44px;height:44px;border-radius:50%;padding:0;flex:none}
.cost{display:flex;justify-content:space-between;gap:6px;font-size:10.5px;color:var(--fg-8a98bb);margin:7px 2px 0}
.cost svg{width:12px;height:12px;vertical-align:-2px}
.address{margin:8px 0 6px;background:var(--bg-050a1c);border:1px solid var(--border-2d4070);border-radius:10px;padding:10px;display:flex;justify-content:space-between;align-items:center;gap:8px}
.copy{font-size:12px;color:var(--fg-9bbcff);border:0;background:none;display:flex;gap:4px;align-items:center;white-space:nowrap}
.banner{padding:8px 11px;border-radius:10px;font-size:12px;margin:8px 0;line-height:1.4}
.banner.ok{background:var(--success-bg);border:1px solid var(--border-2fd28a);color:var(--fg-7ff4ba)}
.banner.err{background:var(--error-bg);border:1px solid var(--border-d94c4c);color:var(--fg-ffa3a3)}
.modal-bg{position:fixed;inset:0;background:var(--scrim);display:flex;align-items:center;justify-content:center;padding:18px;z-index:50}
.modal{width:100%;max-width:360px;max-height:88vh;overflow-y:auto;background:var(--modal);border:1px solid var(--border-2e4274);border-radius:16px;padding:16px}
.badge{display:inline-flex;align-items:center;justify-content:center;min-width:19px;height:19px;padding:0 5px;border-radius:10px;background:var(--badge);color:var(--qr-bg);font-size:11px;font-weight:700;flex:none}
.navbtn{position:relative}.navbtn .badge{position:absolute;top:2px;right:4px;min-width:17px;height:17px;font-size:10px}
.role-label{display:inline-flex;align-items:center;flex:none;margin-left:2px;padding:1px 6px;border-radius:6px;font:600 10px/1.4 -apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;white-space:nowrap;vertical-align:middle}
.role-admin{color:var(--fg-f3d99b);background:var(--bg-d6ad4726);border:1px solid var(--border-d6ad4755)}.role-moderator{color:var(--fg-9fe0d0);background:var(--bg-48bda226);border:1px solid var(--border-48bda255)}
.person-label{flex-wrap:wrap;row-gap:3px}.group-member{flex-wrap:wrap;gap:6px;padding:5px 0}.member-actions{display:flex;gap:4px;flex-wrap:wrap;margin-left:auto}
.group-member .hide-chat{min-height:32px;padding:4px 6px;min-width:32px;font-size:11px}
.pending-invites{margin:0 0 10px;border-color:var(--border-638fff);flex:none}.pending-invites>.small{font-weight:600;margin-bottom:6px}.pending-invite+.pending-invite{border-top:1px solid var(--border-293d6b);margin-top:8px;padding-top:8px}
.action-progress{display:inline-flex;align-items:center;justify-content:center;gap:6px;cursor:wait;opacity:.9}
.action-spinner{display:inline-block;width:12px;height:12px;flex:none;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:action-spin .7s linear infinite}
@keyframes action-spin{to{transform:rotate(360deg)}}
#group-action-toast{position:fixed;z-index:100;top:12px;left:50%;transform:translateX(-50%);width:min(390px,calc(100% - 28px));box-shadow:0 6px 24px var(--shadow-0009);overflow-wrap:anywhere}
#group-action-toast.ok{background:var(--success-toast)}#group-action-toast.err{background:var(--error-toast)}
.g-tag{font-size:10px;padding:1px 6px;border-radius:6px;background:var(--bg-192c5c);color:var(--fg-9bbcff);border:1px solid var(--border-35569c);flex:none}
.sender{font-size:11px;color:var(--fg-8fb4ff);font-weight:600;margin-bottom:4px;display:flex;justify-content:space-between;align-items:center;gap:8px}
.hide-u{background:none;border:0;color:var(--fg-7e8eb4);font-size:10px;text-decoration:underline;padding:0}
.inv-card{border:1px solid var(--border-3d5ea8);background:var(--bg-0e1c42);border-radius:11px;padding:9px;margin-top:2px}
.inv-card .btns{display:flex;gap:6px;margin-top:8px}.inv-card .btn{min-height:34px;padding:6px 10px;font-size:12px}
.tabs{display:flex;gap:6px;margin:10px 0}.tabs button{flex:1;min-height:34px;padding:6px;border-radius:9px;border:1px solid var(--border-2e4274);background:var(--secondary);color:var(--fg-b8c7ea);font-size:12px}
.tabs button.active{background:var(--tab-active);border-color:var(--border-638fff);color:var(--qr-bg)}
.top-btns{display:flex;gap:6px;flex:none}

.tip-message-row{display:flex;align-items:center;gap:4px;align-self:flex-start;max-width:100%;min-width:0}
.tip-message-row.own{align-self:flex-end;flex-direction:row-reverse}
.tip-message-row>.bubble{max-width:calc(100% - 76px);min-width:0;flex:0 1 auto}
.tip-message-row.own>.bubble{max-width:calc(100% - 40px)}
.message-actions{display:flex;align-items:center;flex:none;gap:0}
.tip-plus,.reply-button{width:32px;height:36px;border:0;background:transparent;color:var(--fg-a5b6dd);opacity:.18;font-size:20px;line-height:1;border-radius:10px;padding:0;transition:opacity .15s;touch-action:manipulation}
.reply-button{font-size:17px}
.tip-message-row:hover .tip-plus,.tip-message-row:hover .reply-button,.tip-message-row:focus-within .tip-plus,.tip-message-row:focus-within .reply-button,.tip-plus:hover,.reply-button:hover{opacity:1}
.tip-plus:hover,.reply-button:hover{background:var(--bg-1b2b55);color:var(--heading)}
@media(hover:none){.tip-plus,.reply-button{width:36px;height:42px;opacity:.42}.tip-message-row>.bubble{max-width:calc(100% - 80px)}.tip-message-row.own>.bubble{max-width:calc(100% - 44px)}.tip-plus:active,.reply-button:active{opacity:1;background:var(--bg-1b2b55)}}
#tip-mini-menu{position:fixed;z-index:150;display:flex;align-items:center;gap:3px;padding:5px;border:1px solid var(--border-3b528c);border-radius:14px;background:var(--bg-101c3bfa);box-shadow:0 8px 28px var(--shadow-000b);max-width:calc(100vw - 16px)}
#tip-mini-menu button{min-height:40px;padding:6px 10px;border:0;border-radius:9px;background:var(--bg-1b2c57);white-space:nowrap;font-size:13px}
#tip-mini-menu button:hover,#tip-mini-menu button:focus-visible{background:var(--hover)}
.tip-marker{margin-top:6px;font-size:11px;color:var(--fg-f2d58c)}
.bubble{user-select:text;-webkit-user-select:text}
.reply-quote{display:flex;flex-direction:column;gap:2px;width:100%;min-width:0;box-sizing:border-box;text-align:left;padding:5px 8px;margin:0 0 7px;border:0;border-left:3px solid var(--border-83aaff);border-radius:5px;background:var(--bg-ffffff12);color:inherit;font-size:12px;line-height:1.3}
.reply-quote b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.reply-quote span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;opacity:.85}
.reply-bar{display:flex;align-items:center;gap:8px;margin-bottom:8px}
.reply-bar .reply-quote{flex:1;margin:0;background:var(--bg-111d3e)}
#btn-cancel-reply{width:38px;height:38px;flex:none;border:0;border-radius:50%;background:transparent;color:var(--fg-b3c0df);font-size:16px}
.reply-highlight{animation:reply-highlight 1.8s ease}
@keyframes reply-highlight{0%,40%{outline:2px solid var(--border-9dc0ff);box-shadow:0 0 18px var(--shadow-83aaffaa);background-color:var(--highlight)}100%{outline:2px solid transparent;box-shadow:none}}
#copy-toast{position:fixed;z-index:160;bottom:100px;left:50%;transform:translateX(-50%);padding:9px 16px;border-radius:10px;background:var(--bg-17284f);border:1px solid var(--border-4663a5);font-size:13px}
#payment-dialog .label-field{display:block;margin:12px 0 5px;font-size:13px}
#payment-dialog .input{width:100%}
.pay-amount{font-size:28px;font-weight:700;text-align:center;margin:18px 0}
.pay-details{display:flex;flex-direction:column;gap:10px;margin:12px 0;font-size:13px}
.pay-details>div{display:flex;justify-content:space-between;gap:12px;border-bottom:1px solid var(--border-293d6b);padding-bottom:8px}
.pay-details b{text-align:right;overflow-wrap:anywhere;min-width:0}
.pay-details b .mono{display:block;font-weight:400;font-size:11px;margin-top:3px}
.pay-blackhole{background:var(--blackhole);border:2px solid var(--border-ff5367);color:var(--heading);padding:12px;border-radius:10px;margin:12px 0;line-height:1.4;font-size:14px}
.pay-blackhole label{display:flex;align-items:center;gap:8px;margin-top:10px;font-weight:600}
.pay-blackhole input{width:20px;height:20px;flex:none}
.pay-buttons{display:flex;gap:8px;margin-top:16px}.pay-buttons .btn{flex:1;width:auto}
.pay-hash{margin-top:12px;font-size:12px;overflow-wrap:anywhere}
.pay-match{display:flex;flex-direction:column;align-items:flex-start;width:100%;padding:9px;margin-top:4px;background:var(--bg-111d3e);border:1px solid var(--border-293d6b);border-radius:8px;text-align:left;overflow-wrap:anywhere}
.payment-notice{align-self:center;max-width:92%;padding:9px 12px;margin:4px 0;border:1px solid var(--border-36518c);border-radius:12px;background:var(--bg-101d3d);color:var(--fg-f2d58c);font-size:13px;line-height:1.4;text-align:center;overflow-wrap:anywhere}
.payment-notice-meta{display:flex;justify-content:center;gap:10px;margin-top:5px;font-size:11px;color:var(--fg-8493b8)}
.payment-notice-meta a{color:var(--fg-a5c0ff)}
.chathead>[data-live=chat-peer]{flex:1;overflow-wrap:anywhere}
.chathead:has(>.hide-chat[data-pay-open]){flex-wrap:wrap;gap:6px 8px}
.chathead:has(>.hide-chat[data-pay-open])>[data-live=chat-peer]{flex:1 1 calc(100% - 110px)}
.chathead:has(>.hide-chat[data-pay-open])>.hide-chat{flex:1 1 auto;min-height:32px;padding:4px 6px}
.copy-address{display:inline-flex;align-items:center;gap:4px;max-width:100%;vertical-align:middle;cursor:pointer;border-radius:4px}
.copy-address svg{flex:none;width:13px;height:13px;color:var(--fg-a5c0ff)}
.copy-address:hover,.copy-address:focus-visible{color:var(--heading);text-decoration:underline}
.group-plus{width:40px;height:44px;min-height:44px;flex:none;padding:0;border-radius:50%}
#group-plus-menu{position:fixed;z-index:150;padding:5px;border:1px solid var(--border-3b528c);border-radius:14px;background:var(--bg-101c3bfa);box-shadow:0 4px 16px var(--shadow-0008)}
#group-plus-menu button{min-height:40px;padding:6px 16px;border:0;border-radius:9px;background:var(--bg-1b2c57);white-space:nowrap}
#tip-mini-menu{flex-wrap:wrap;justify-content:center}
.bubble.poll-bubble{width:330px}
.poll-question{font-weight:600;font-size:15px;overflow-wrap:anywhere}
.poll-kind{margin:2px 0 9px}
.poll-option{display:block;width:100%;text-align:left;margin:6px 0;padding:8px 10px;border:1px solid var(--border-ffffff25);border-radius:10px;background:var(--poll);color:var(--fg-e5ecff);font-size:13px}
.poll-option.selected{border-color:var(--border-70e8b2)}
.poll-option:disabled{cursor:default;opacity:.9}
.poll-option-line{display:flex;justify-content:space-between;gap:8px;margin-bottom:6px;overflow-wrap:anywhere}
.poll-option-line>span:last-child{white-space:nowrap;color:var(--fg-b3c0df)}
.poll-bar{display:block;height:6px;border-radius:4px;background:var(--border-ffffff20);overflow:hidden}
.poll-bar>span{display:block;height:100%;background:linear-gradient(90deg,var(--bg-4d91ff),var(--bg-9476ff));border-radius:4px}
.poll-footer{display:flex;justify-content:space-between;flex-wrap:wrap;gap:5px;margin-top:9px;font-size:11px;color:var(--fg-d2defa)}
.poll-voters{margin-top:7px;font-size:12px;color:var(--fg-c3d2f5);overflow-wrap:anywhere}
.poll-voters summary{cursor:pointer;color:var(--fg-b5cbff)}
.poll-submit{min-height:34px;padding:6px 10px;font-size:12px;margin-top:8px}
.poll-progress{margin-top:8px;font-size:12px}
.poll-error{color:var(--fg-ffb4b4);margin-top:7px}
.poll-edit-option{display:flex;gap:6px;margin-bottom:6px}
#poll-dialog{z-index:200}
.message-link{color:var(--fg-b9d2ff);text-decoration:underline;overflow-wrap:anywhere;cursor:pointer}
#copy-toast{z-index:300}
#link-confirm{z-index:210}#link-confirm .link-domain{margin-top:12px;font-size:14px}
#link-confirm h3,#link-confirm .link-domain,#link-confirm .link-full-url{overflow-wrap:anywhere}
#link-confirm .link-full-url{font-size:13px;line-height:1.5;margin-top:12px;color:var(--fg-dfe8ff);user-select:text;-webkit-user-select:text}
#link-confirm a.btn{text-decoration:none}
.mention{color:var(--fg-c9dcff);background:var(--bg-638fff40);border-radius:5px;padding:0 3px;font-weight:600;cursor:pointer;overflow-wrap:anywhere}
.mention-me{color:var(--fg-fff0b3);background:var(--bg-ffd16633)}
.bubble.mentioned-me{border-color:var(--border-ffd166);box-shadow:0 0 0 1px var(--shadow-ffd16666)}
.badge.mention-badge{background:var(--bg-a97816);flex:none}
#mention-menu{position:fixed;z-index:180;max-height:240px;overflow-y:auto;padding:5px;border:1px solid var(--border-3b528c);border-radius:12px;background:var(--bg-101c3bfa);box-shadow:0 4px 16px var(--shadow-0008)}
#mention-menu button{display:flex;align-items:center;gap:8px;width:100%;min-height:44px;padding:6px 8px;border:0;border-radius:8px;background:transparent;text-align:left;font-size:13px}
#mention-menu button[aria-selected=true],#mention-menu button:hover{background:var(--bg-3155aa66)}
#mention-menu .mention-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#mention-menu .mono{flex:none;font-size:11px}
#payment-dialog .action-spinner{margin-right:6px}
html body input,html body textarea,html body select{font-size:16px!important}
.nav a.navbtn{text-decoration:none}
.message-translation{margin-top:6px;font-size:13px;line-height:1.4}
.message-translation .translation-label{border-top:1px solid var(--border-293d6b);padding-top:6px;color:var(--fg-9bbcff);font-size:11px;margin-bottom:3px}
.message-translation .translation-text{white-space:pre-wrap;overflow-wrap:anywhere;margin-bottom:4px;color:var(--heading)}
.message-translation .translation-status{color:var(--fg-b3c0df);font-size:12px}
.message-translation progress{display:block;width:100%;min-width:120px;height:6px;margin-top:5px;accent-color:var(--bg-638fff)}
.translate-link{display:inline-block;background:none;border:0;padding:4px 0;color:var(--fg-a5c0ff);font:inherit;font-size:12px;text-decoration:underline;text-underline-offset:2px;cursor:pointer;touch-action:manipulation}

.docs-footer{display:flex;justify-content:center;align-items:center;gap:16px;flex:none;text-align:center}
a.help-link{text-underline-offset:2px}
html[data-theme=light]{color-scheme:light}
html[data-theme=dark]{color-scheme:dark}
html[data-theme=light] ::placeholder{color:var(--fg-8a98bb);opacity:1}
html[data-theme=dark] ::placeholder{color:var(--fg-8a98bb);opacity:1}
`;

bundle = (await minify(bundle, { compress: { passes: 3 }, mangle: true, format: { comments: false } })).code;
const themeScript = "try{var t=localStorage.getItem('" + (mainnet ? 'mainnet_' : '') + "orbit_theme');if(t=='light'||t=='dark'){document.documentElement.setAttribute('data-theme',t);document.querySelector('meta[name=theme-color]').setAttribute('content',t=='light'?'#f5f6f8':'#181818')}}catch(e){}";

// Keep readable palette names in source and shorten them only in the published app.
const themeVars = [...new Set([...css.matchAll(/var\(--([\w-]+)\)/g)].map(m => m[1]))];
const shortVars = new Map(themeVars.map((name, i) => [name, i.toString(36)]));
function compactThemeVars(text) {
  return text
    .replace(/var\(--([\w-]+)\)/g, (m, n) => shortVars.has(n) ? 'var(--' + shortVars.get(n) + ')' : m)
    .replace(/--([a-zA-Z][\w-]*):/g, (m, n) => shortVars.has(n) ? '--' + shortVars.get(n) + ':' : m);
}
const publishedCss = compactThemeVars(css);
bundle = compactThemeVars(bundle);
const appVersion = (await import('node:crypto')).createHash('sha256').update(bundle).update(themeScript).update(publishedCss).digest('hex').slice(0, 16);
const html = '<!doctype html><html lang="en"><head><meta name="orbit-version" content="' + appVersion + '"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover"><meta name="theme-color" content="#060a18"><title>Orbit Chat · '+(mainnet ? 'Xahau Mainnet':'Xahau Testnet')+'</title><script>' + themeScript + '</script><style>' + publishedCss.replace(/\n/g, '') + '</style></head><body><div id="app"></div><script>' + bundle + '</script></body></html>';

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
