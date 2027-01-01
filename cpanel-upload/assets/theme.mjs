import {createElement as h,useEffect,useState} from './react-vendor.mjs';

// localStorage is used only when the visitor opts in under Cookie settings.
// sessionStorage carries the choice between pages for the current browser session.
const preferenceKey='karstation-home-preferences';
const sessionKey='karstation-theme-session';
const defaults={theme:'light',language:'en-GB',remember:false};
const validTheme=value=>value==='dark'||value==='light';

function readPreferences() {
  let prefs=defaults;
  try {
    const p=JSON.parse(localStorage.getItem(preferenceKey)||'{}');
    if (p.remember===true) prefs={...defaults,...p,theme:validTheme(p.theme)?p.theme:'light'};
  } catch { /* Storage unavailable. */ }
  try {
    const theme=sessionStorage.getItem(sessionKey);
    if (validTheme(theme)) prefs={...prefs,theme};
  } catch { /* Storage unavailable. */ }
  return prefs;
}
function applyTheme(theme) {
  const root=globalThis.document?.documentElement;
  if (root?.dataset) root.dataset.theme=theme;
}
// Applied before the first render so a saved dark theme does not flash light.
applyTheme(readPreferences().theme);

export function usePreferences() {
  const [prefs,setPrefs]=useState(readPreferences);
  useEffect(()=>{
    applyTheme(prefs.theme);
    try { sessionStorage.setItem(sessionKey,prefs.theme); } catch {}
    try {
      if (prefs.remember) localStorage.setItem(preferenceKey,JSON.stringify(prefs));
      else localStorage.removeItem(preferenceKey);
    } catch { /* Preferences work in memory when storage is unavailable. */ }
  },[prefs]);
  return [prefs,patch=>setPrefs(p=>({...p,...patch}))];
}

const iconPaths={
  menu:'M3 6h18M3 12h18M3 18h18', close:'M6 6l12 12M18 6L6 18',
  sun:'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
  moon:'M20 15.5A9 9 0 0 1 8.5 4 9 9 0 1 0 20 15.5z',
  workflow:'M4 5h5v5H4zM15 14h5v5h-5zM9 7h6v9h0M6 10v8h7',
  grid:'M3 3h8v8H3zM13 3h8v8h-8zM3 13h8v8H3zM13 13h8v8h-8z',
  chart:'M3 20h18M6 17v-5M12 17V7M18 17V3',
  document:'M6 3h8l5 5v13H6zM14 3v6h5M9 13h7M9 17h7',
  globe:'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM2 12h20M12 2c5 5 5 15 0 20M12 2c-5 5-5 15 0 20'
};
export function Icon({name,size=20}) {
  return h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',
    strokeWidth:1.7,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true},
    h('path',{d:iconPaths[name]||iconPaths.grid}));
}
export function ThemeToggle({prefs,change,t}) {
  const dark=prefs.theme==='dark', label=t(dark?'Light mode':'Dark mode');
  return h('button',{type:'button',className:'icon-button theme-button',
    onClick:()=>change({theme:dark?'light':'dark'}),'aria-label':label,title:label},
    h(Icon,{name:dark?'sun':'moon'}));
}
export function MenuToggle({open,onToggle,controls,t}) {
  return h('button',{type:'button',className:'icon-button menu-button','aria-expanded':open,
    'aria-controls':controls,'aria-label':t(open?'Close':'Menu'),onClick:onToggle},
    h(Icon,{name:open?'close':'menu'}));
}
