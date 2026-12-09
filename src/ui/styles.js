export const CSS = `
:host{all:initial}
.p{position:fixed;z-index:2147483000;width:360px;max-height:80vh;display:flex;flex-direction:column;background:#1d1a14ee;color:#eadfc8;
   border:1px solid #8a6d2f;border-radius:8px;font:12px/1.35 system-ui,Segoe UI,sans-serif;box-shadow:0 6px 24px #000a}
.h{display:flex;align-items:center;gap:6px;padding:6px 8px;background:#2b2418;border-bottom:1px solid #5b4720;cursor:move;border-radius:8px 8px 0 0;user-select:none}
.h b{flex:1;color:#f3c55b;font-size:13px}
.h small{color:#8f8166;font-weight:400}
.h button{all:unset;cursor:pointer;padding:0 6px;color:#f3c55b;font-size:14px}
.b{overflow:auto;padding:8px;display:flex;flex-direction:column;gap:8px}
.notice{background:#4a3a12;border:1px solid #a07a20;border-radius:5px;padding:5px 7px;color:#ffe3a3}
.set{display:grid;grid-template-columns:1fr 1fr;gap:3px 8px}
.set label{display:flex;gap:5px;align-items:center;cursor:pointer}
.pace{display:flex;gap:6px;align-items:center;grid-column:1/3}
.pace input{width:44px;background:#0006;color:#eadfc8;border:1px solid #5b4720;border-radius:4px;padding:1px 3px}
.row{border:1px solid #3d3220;border-radius:6px;padding:4px;background:#0003}
.row.head{opacity:.8}
.rh{display:flex;align-items:center;gap:6px;margin-bottom:3px;color:#bfae8a}
.pin{all:unset;cursor:pointer;opacity:.35}.pin.on{opacity:1}
.chips{display:flex;flex-direction:column;gap:2px}
.chip{display:flex;gap:6px;align-items:center;padding:3px 5px;border-radius:4px;cursor:pointer;border:1px solid transparent}
.chip:hover{background:#ffffff10}
.chip.sel{border-color:#6f5a2c}
.chip.plan{background:#3a5a2a55;border-color:#79b04f}
.chip.off{opacity:.38}
.chip .n{flex:1;min-width:0}
.chip .n small{display:block;color:#a99a7c}
.tag{font-size:10px;padding:0 4px;border-radius:3px;background:#5b4720;color:#ffe3a3;white-space:nowrap}
.tag.q{background:#6b5310}.tag.s{background:#365a6e}.tag.u{background:#7a3b1d}.tag.v{background:#2f4d2a;color:#cfeec4}
.tabs{display:flex;gap:4px;margin-bottom:6px}.tab{flex:1;background:#2a251c;border:1px solid #6d5a33;color:#eadfc8;border-radius:4px;padding:3px;cursor:pointer;font:inherit}.tab.on{background:#5b4720;color:#ffe3a3}
.own{margin:2px 0}.own summary{cursor:pointer}
.p.wide{width:460px}
.sec{font-weight:600;margin:8px 0 4px;color:#ffe3a3}.blk{display:block;margin:2px 0}.log{max-height:120px;overflow:auto}
table.lv{width:100%;border-collapse:collapse}table.lv td,table.lv th{padding:1px 4px;border-bottom:1px solid #3a3122;text-align:left}table.lv .r{text-align:right}table.lv .chg{color:#9fe08f;font-weight:700}
select{background:#2a251c;color:#eadfc8;border:1px solid #6d5a33;border-radius:3px;font:inherit}
.btns{display:flex;gap:6px}
.btns button{flex:1;cursor:pointer;padding:6px;border-radius:5px;border:1px solid #8a6d2f;background:#3b2f19;color:#f3c55b;font-weight:600}
.btns button.go{background:#56401a}
.btns button.sm{flex:0 0 auto;font-weight:400;color:#bfae8a}
.st{min-height:16px;color:#cfe3a8}.st.err{color:#ff9d7a}
.hsv{padding:3px 8px;background:#1a1712;color:#8f8166;border-bottom:1px solid #3a2f1a;font-size:11px}.hsv.run{color:#cfe3a8;background:#1d2a14}.hsv.err{background:#3a1a14;color:#ff9d7a}
.hst{padding:4px 8px;background:#1d2a14;color:#cfe3a8;border-bottom:1px solid #3a4a2a;font-size:12px;position:sticky;top:0}.hst.err{background:#3a1a14;color:#ff9d7a}
.spin{display:inline-block;width:9px;height:9px;margin-right:6px;border:2px solid #cfe3a8;border-top-color:transparent;border-radius:50%;animation:swspin .8s linear infinite;vertical-align:-1px}@keyframes swspin{to{transform:rotate(360deg)}}
.plan{color:#bfae8a}
.help{color:#8f8166;font-size:11px}
`;
