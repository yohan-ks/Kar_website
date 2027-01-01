import {createElement as h,useEffect,useState,Fragment} from './react-vendor.mjs';
import {listedMarkets,planRules} from './pricing.mjs';

const nationalRules = {
  LK: "Under section 6(2) of the Intellectual Property Act, No. 36 of 2003, qualifying works are protected by the fact of their creation without registration. Original computer programs are included under section 6(1)(a).",
  GB: "Under sections 1 and 3 of the Copyright, Designs and Patents Act 1988, original computer programs qualify as literary works. Copyright arises when the work is recorded, without registration.",
  US: "Under 17 U.S.C. § 102(a), copyright arises when original works, including eligible computer code, are fixed in a tangible medium. Registration is separate and can affect enforcement and remedies.",
  CA: "Under sections 2 and 5 of the Copyright Act, qualifying original computer programs are protected as literary works. Copyright subsists without registration where the Act’s eligibility requirements are met.",
  AU: "Under sections 10 and 32 of the Copyright Act 1968, copyright subsists in qualifying original computer programs as literary works without registration.",
  NZ: "Under sections 2 and 14 of the Copyright Act 1994, copyright subsists in qualifying original computer programs as literary works without registration.",
  IN: "Under sections 2(o) and 13 of the Copyright Act, 1957, qualifying original computer programs are protected as literary works without registration.",
  DE: "Under section 69a of the Copyright Act (Urheberrechtsgesetz), computer programs that are their authors’ own intellectual creations are protected without registration.",
  FR: "Under Articles L111-1 and L112-2(13°) of the Intellectual Property Code, copyright in qualifying original software arises on creation without registration.",
  JP: "Under Articles 10(1)(ix) and 17(2) of the Copyright Act, qualifying program works are protected without registration or other formalities.",
};

const euCountries = new Set("AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE".split(" "));
const euRule = "National law implementing Article 1 of Directive 2009/24/EC protects qualifying original computer programs as literary works without registration.";
const internationalRule = "Copyright in qualifying Platform materials arises automatically where the applicable law provides for it. Where the Berne Convention applies, Article 5(2) provides protection without formalities for rights under the Convention outside the work’s country of origin.";

export function copyrightNotice(country) {
  let place='';
  try { if (/^[A-Z]{2}$/.test(country||'') && country!=='XX') place=new Intl.DisplayNames(['en'],{type:'region',fallback:'none'}).of(country)||''; } catch {}
  const rule=nationalRules[country] || (euCountries.has(country)?euRule:internationalRule);
  return `15.17A Copyright protection${place?` — ${place}`:''}. ${rule} This notice explains local copyright protection. The Agreement’s governing law, mandatory rights and statutory exceptions continue to apply.`;
}

// [label, per plan: [included per month, cents per item] or null when unavailable]
const usageItems = [
  ["Estimates", [[50, 3], [100, 2], [200, 2]]],
  ["Job cards", [[50, 5], [100, 4], [200, 4]]],
  ["Pro forma invoices", [[50, 5], [100, 4], [200, 4]]],
  ["Tax / VAT invoices", [[50, 5], [100, 4], [200, 4]]],
  ["Trial balance reports", [[0, 2000], [0, 3000], [0, 6000]]],
  ["Profit and loss reports", [null, [0, 5000], [0, 9000]]],
  ["Quarterly VAT return reports", [null, [0, 5000], [0, 9000]]],
  ["Procurement approvals up to purchase order", [null, [600, 4], [1200, 3]]],
  ["Goods received notes (GRNs)", [[200, 8], [600, 7], [1200, 6]]],
  ["Vehicle verifications", [[0, 150], [0, 150], [0, 150]]],
  ["User verifications", [[0, 15], [0, 15], [0, 15]]],
  ["Customer verifications", [[0, 15], [0, 15], [0, 15]]],
];
const includedFeatures=["Technician incentives","Customer relationship management (CRM)","Vehicle photos at check-in and check-out"];
const plans=Object.entries(planRules);
const usd=cents=>'$'+(cents/100).toFixed(2);
const scheduleTitle='Schedule 5 — Usage allowances and charges';

function table(caption,first,rows) {
  return h('div',{className:'legal-table',role:'region','aria-label':caption,tabIndex:0},
    h('table',null,h('caption',null,caption),
      h('thead',null,h('tr',null,[first,...plans.map(([name])=>name)].map(x=>h('th',{key:x,scope:'col'},x)))),
      h('tbody',null,rows.map(([label,cells])=>h('tr',{key:label},h('th',{scope:'row'},label),cells.map((c,i)=>h('td',{key:i},c)))))));
}
function UsageSchedule({sinhala}) {
  const S=sinhala?siLabels:null, label=x=>S?S.usage[x]||x:x;
  return h('section',{id:'usage-allowances',className:'legal-section'},h('h2',null,S?S.schedule:scheduleTitle),
    h('p',null,S?S.scheduleIntro:'This schedule applies under clause 7. All amounts are in US dollars. Monthly allowances reset each billing month. Quoted charges, applicable taxes and any agreed exceptions are shown before confirmation.'),
    table(S?S.usageCaption:'Monthly allowances and charges for standard plans',S?S.feature:'Feature',[
      [S?S.users:'Users included',plans.map(([,p])=>String(p.included))],
      ...usageItems.map(([name,rates])=>[label(name),rates.map(r=>!r?(S?S.unavailable:'Unavailable'):r[0]>0?[(S?S.included(r[0]):r[0]+' included'),h('br',{key:'b'}),usd(r[1])+' '+(S?S.extra:'per extra item')]:usd(r[1])+' '+(S?S.perItem:'per item'))]),
      [label('HRM and monthly payroll'),plans.map(([,p])=>S?S.userIncluded(p.included):p.included+(p.included===1?' user included':' users included'))],
      ...includedFeatures.map(name=>[label(name),plans.map(()=>S?S.includedWord:'Included')])]),
    table(S?S.extraCaption:'Monthly charge per user above the included allowance',S?S.market:'Billing market',
      (S?S.markets:['Sri Lanka','Listed markets','All other markets']).map((m,i)=>[m,plans.map(([,p])=>usd(p.extra[i]))])),
    h('p',null,(S?S.listed:'Listed markets (country or territory codes) ')+[...listedMarkets].join(', ')+'.'),
    h('p',null,S?S.inspection:'Where the Sri Lanka inspection and certification centre offer applies, it includes one Admin Plus user and one Technician. Additional users require a separate plan or order.'));
}

function block([kind,a,b,rows],key) {
  if (kind==='title') return h('h2',{key,className:'legal-title'},a);
  if (kind==='meta') return h('p',{key,className:'legal-meta'},a);
  if (kind==='c') { const i=a.indexOf(' '); return h('p',{key},h('strong',{className:'legal-number'},a.slice(0,i)),a.slice(i)); }
  if (kind==='dl') return h('div',{key,className:'legal-table'},h('table',null,
    h('thead',null,h('tr',null,h('th',{scope:'col'},a),h('th',{scope:'col'},b))),
    h('tbody',null,rows.map(([x,y])=>h('tr',{key:x},h('th',{scope:'row'},x),h('td',null,y))))));
  return h('p',{key},a);
}
function blocks(list) {
  const out=[];
  for (let i=0;i<list.length;i++) {
    if (list[i][0]!=='li') { out.push(block(list[i],i)); continue; }
    const start=i, items=[];
    while (list[i]?.[0]==='li') { items.push(h('li',{key:i},list[i][1])); i++; }
    i--; out.push(h('ul',{key:start},items));
  }
  return out;
}

// Interface labels for the Sinhala document. The document text itself comes from the bundled translation.
const siLabels={contents:'අන්තර්ගතය',jump:'උපලේඛනය 5 හි භාවිත සීමා සහ ගාස්තු වෙත යන්න',
  schedule:'උපලේඛනය 5 — භාවිත සීමා සහ ගාස්තු',
  scheduleIntro:'මෙම උපලේඛනය 7 වගන්තිය යටතේ අදාළ වේ. සියලුම මුදල් ඇමරිකානු ඩොලර් වලින් වේ. මාසික භාවිත සීමා සෑම බිල්පත් මාසයකම නැවත සකසනු ලැබේ. උපුටා දක්වන ලද ගාස්තු, අදාළ බදු සහ එකඟ වූ ඕනෑම ව්‍යතිරේකයක් තහවුරු කිරීමට පෙර පෙන්වනු ලැබේ.',
  usageCaption:'සම්මත සැලසුම් සඳහා මාසික භාවිත සීමා සහ ගාස්තු',feature:'විශේෂාංගය',users:'ඇතුළත් පරිශීලකයින්',
  included:n=>n+' ඇතුළත්',extra:'අමතර අයිතමයකට',perItem:'අයිතමයකට',unavailable:'ලබා ගත නොහැක',includedWord:'ඇතුළත්',
  userIncluded:n=>n+(n===1?' පරිශීලකයෙකු ඇතුළත්':' පරිශීලකයින් ඇතුළත්'),
  extraCaption:'ඇතුළත් සීමාවට වැඩි එක් පරිශීලකයෙකු සඳහා මාසික ගාස්තුව',market:'බිල්පත් වෙළඳපොළ',
  markets:['ශ්‍රී ලංකාව','ලැයිස්තුගත වෙළඳපොළ','සියලුම අනෙකුත් වෙළඳපොළ'],
  listed:'ලැයිස්තුගත වෙළඳපොළ (රට හෝ භූමි කේත): ',
  inspection:'ශ්‍රී ලංකා පරීක්ෂණ සහ සහතික කිරීමේ මධ්‍යස්ථාන පිරිනැමීම අදාළ වන විට, එයට එක් Admin Plus පරිශීලකයෙකු සහ එක් කාර්මික ශිල්පියෙකු ඇතුළත් වේ. අමතර පරිශීලකයින් සඳහා වෙනම සැලැස්මක් හෝ ඇණවුමක් අවශ්‍ය වේ.',
  usage:{'Estimates':'ඇස්තමේන්තු','Job cards':'රැකියා කාඩ්පත්','Pro forma invoices':'ප්‍රො ෆෝමා ඉන්වොයිසි','Tax / VAT invoices':'බදු / වැට් ඉන්වොයිසි','Trial balance reports':'ශේෂ පිරික්සුම් වාර්තා','Profit and loss reports':'ලාභ අලාභ වාර්තා','Quarterly VAT return reports':'කාර්තුමය වැට් වාර්තා','Procurement approvals up to purchase order':'මිලදී ගැනීමේ ඇණවුම දක්වා ප්‍රසම්පාදන අනුමැතිය','Goods received notes (GRNs)':'භාණ්ඩ ලැබුණු සටහන් (GRN)','Vehicle verifications':'වාහන සත්‍යාපන','User verifications':'පරිශීලක සත්‍යාපන','Customer verifications':'පාරිභෝගික සත්‍යාපන','Technician incentives':'කාර්මික ශිල්පී දිරිගැන්වීම්','Customer relationship management (CRM)':'පාරිභෝගික සම්බන්ධතා කළමනාකරණය (CRM)','Vehicle photos at check-in and check-out':'පැමිණීමේදී සහ පිටවීමේදී වාහන ඡායාරූප','HRM and monthly payroll':'HRM සහ මාසික වැටුප්'},
  notice:'මෙම පරිවර්තනය යොමු කිරීම සඳහා පමණි. මුල් ඉංග්‍රීසි අනුවාදය බලසහිත ලේඛනයයි.',
  english:'මුල් ඉංග්‍රීසි අනුවාදය',sinhala:'සිංහල පරිවර්තනය',
  intro:'මෙය KARSTATION හි සාමාන්‍ය වේදිකා ලේඛනයයි. ලේඛනයේ විස්තර කර ඇති පරිදි අදාළ ගිණුම් අනුවාදය සහ අත්සන් කළ ඕනෑම ගිවිසුමක් ප්‍රමුඛ වේ.',
  questions:'ප්‍රශ්න සඳහා, ',privacyQuestions:'රහස්‍යතා ප්‍රශ්න හෝ ඉල්ලීම් සඳහා, ',contact:'අප හා සම්බන්ධ වන්න',customerService:'පාරිභෝගික සේවය අමතන්න',
  loading:'පූරණය වෙමින්…',failed:'ලේඛනය පූරණය කළ නොහැකි විය. පිටුව නැවුම් කරන්න හෝ '};

function loadDocument(privacy,sinhala) {
  if (privacy) return sinhala?import('./legal-privacy-si.mjs'):import('./legal-privacy.mjs');
  return sinhala?import('./legal-terms-si.mjs'):import('./legal-terms.mjs');
}

export default function LegalDocument({privacy,country,language}) {
  const sinhala=language==='si';
  const L=sinhala?siLabels:null;
  const [english,setEnglish]=useState(false);
  const showSinhala=sinhala&&!english;
  const [state,setState]=useState({});
  useEffect(()=>{
    let live=true;
    setState({});
    loadDocument(privacy,showSinhala)
      .then(m=>live&&setState({doc:m.default,sinhala:showSinhala}),()=>live&&setState({failed:true}));
    return ()=>{live=false;};
  },[privacy,showSinhala]);
  useEffect(()=>{
    if (!state.doc) return;
    const id=new URLSearchParams(location.search).get('section')==='usage'?'usage-allowances':(location.hash||'').slice(1);
    if (id) document.getElementById(id)?.scrollIntoView?.({block:'start'});
  },[state.doc]);
  if (state.failed) return h('section',{className:'form-panel narrow'},h('p',{role:'alert'},L?L.failed:'The document could not be loaded. Refresh the page or contact ',
    h('a',{href:'mailto:info@karstation.com',className:'text-link'},'info@karstation.com'),'.'));
  if (!state.doc) return h('p',{role:'status'},L?L.loading:'Loading…');

  const sections=[{id:'',title:'',items:[]}];
  for (const item of state.doc) {
    if (item[0]==='h') sections.push({id:'section-'+sections.length,title:item[1],items:[]});
    else {
      // The country copyright notice is inserted in the English text; the Sinhala translation does not include it.
      if (!privacy && !state.sinhala && item[1].startsWith('15.18 ')) sections.at(-1).items.push(['c',copyrightNotice(country)]);
      sections.at(-1).items.push(item);
    }
  }
  const toc=sections.slice(1).map(s=>[s.id,s.title]);
  if (!privacy) toc.push(['usage-allowances',state.sinhala?siLabels.schedule:scheduleTitle]);
  const closeToc=ev=>{ const d=ev.currentTarget.closest('details'); if (d) d.open=false; };
  const links=()=>h('ol',null,toc.map(([id,title])=>h('li',{key:id},h('a',{href:'#'+id,onClick:closeToc},title))));
  const si=state.sinhala;
  return h(Fragment,null,
    h('p',{className:'legal-intro'},si?siLabels.intro:'This is KARSTATION’s general platform document. The applicable account version and any signed agreement take precedence as described in the document.'),
    sinhala && h('p',{className:'legal-language-note',role:'status'},
      si?siLabels.notice:'The original English version is the authoritative document. ',
      ' ',h('button',{type:'button',className:'text-link legal-language-switch',onClick:()=>setEnglish(si)},si?siLabels.english:siLabels.sinhala)),
    h('div',{className:'legal-layout',lang:si?'si':'en-GB',dir:'ltr'},
      h('nav',{className:'legal-toc','aria-label':si?siLabels.contents:'Contents'},h('h2',null,si?siLabels.contents:'Contents'),links()),
      h('article',{className:'form-panel legal-document'},
        h('details',{className:'legal-toc-mobile'},h('summary',null,si?siLabels.contents:'Contents'),links()),
        !privacy && h('p',null,h('a',{className:'text-link',href:'#usage-allowances'},si?siLabels.jump:'Jump to the usage allowances and charges in Schedule 5')),
        sections.map(s=>s.id?h('section',{key:s.id,id:s.id,className:'legal-section'},h('h2',null,s.title),blocks(s.items)):h('div',{key:'intro'},blocks(s.items))),
        !privacy && h(UsageSchedule,{sinhala:si}),
        h('p',{className:'legal-contact'},si?(privacy?siLabels.privacyQuestions:siLabels.questions):(privacy?'For privacy questions or requests, ':'For questions, '),
          h('a',{className:'text-link',href:'/contact/'},si?(privacy?siLabels.customerService:siLabels.contact):(privacy?'contact customer service':'contact us')),'.'))));
}
