/* قارئ فواتير PDF (نظام مكتب القلعة): كل صفحة تُحلَّل حسب مواضع النصوص، لا حسب ترتيب النص */
(function(root){
const EMO=/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu;
const norm=s=>s.normalize('NFKC').replace(EMO,'').replace(/\u06CC/g,'ي').replace(/\u06A9/g,'ك').replace(/\u06C0/g,'ه');
const cl=s=>s.replace(/\s+/g,' ').replace(/^[\s,|:]+|[\s,|:]+$/g,'').trim();

function rtl(its){ // عناصر سطر واحد، تُرتَّب من اليمين لليسار، والمسافات تُستنتج من الفراغات
  const a=[...its].sort((p,q)=>q.x-p.x);let out='',prev=null;
  for(const i of a){
    const s=norm(i.s);
    if(prev&&prev.x-(i.x+i.w)>1.5&&!out.endsWith(' ')&&!s.startsWith(' '))out+=' ';
    out+=s;prev=i;
  }
  return out;
}
function lines(its,tol=2.5){
  const a=[...its].sort((p,q)=>q.y-p.y),L=[];
  for(const i of a){const l=L[L.length-1];if(l&&Math.abs(l.y-i.y)<=tol)l.it.push(i);else L.push({y:i.y,it:[i]})}
  return L;
}
const lab=s=>new RegExp(s.replace(/\s/g,'').split('').join('\\s*')+'\\s*:');

function parsePage(its){
  its=its.filter(i=>norm(i.s).trim());
  const w=[];const r={items:[],warn:[]};
  const hit=(re)=>{for(const i of its){const m=norm(i.s).match(re);if(m)return m}return null};
  const mk=hit(/Invoice:\s*(\d+)\s*of\s*(\d+)\s*\|\s*Page:\s*(\d+)\s*of\s*(\d+)/);
  if(mk){r.pi=+mk[1];r.pn=+mk[3];r.pt=+mk[4]}else{r.pn=1;r.pt=1}
  r.batch=(hit(/Batch:\s*(\S+)/)||[])[1]||'';
  r.inv=(hit(/\b(INV-\d+)\b/)||[])[1]||'';
  r.date=(hit(/(\d{4}\/\d{2}\/\d{2})/)||[])[1]||'';
  const left=its.filter(i=>i.x<225&&i.y>700).sort((p,q)=>q.y-p.y||p.x-q.x).map(i=>i.s).join(' ');
  const so=left.match(/SO-\s*\d+(?:\s*-\s*SO-\s*\d+)*/);r.so=so?so[0].replace(/SO-\s+/g,'SO-').replace(/\s+/g,' '):'';
  const hd=its.find(i=>i.x<80&&i.s.trim()==='Qty');
  const headY=hd?hd.y:0;
  const anchors=its.filter(i=>i.x>=495&&/^MKT-\d+$/.test(i.s.trim())).sort((p,q)=>q.y-p.y);
  const lastY=anchors.length?anchors[anchors.length-1].y:headY;
  // بيانات العميل
  const info=its.filter(i=>i.y<700&&i.y>headY+10);
  const txt=lines(info).map(l=>rtl(l.it)).join(' ');
  const keys={cust:'اسم العميل',rep:'المندوب المسؤول',area:'المنطقة',gov:'المحافظة'};
  const pos=[];for(const k in keys){const m=txt.match(lab(keys[k]));if(m)pos.push({k,s:m.index,e:m.index+m[0].length})}
  pos.sort((a,b)=>a.s-b.s);
  pos.forEach((p,n)=>{r[p.k]=cl(txt.slice(p.e,n+1<pos.length?pos[n+1].s:undefined))});
  r.address=[r.area,r.gov].filter(Boolean).join('، ');
  // المواد
  const rows=anchors.map(a=>({a,it:[]}));
  for(const i of its){
    if(i.y>=headY-3||i.y<lastY-16||anchors.includes(i))continue;
    let best=null,bd=1e9;for(const R of rows){const d=Math.abs(R.a.y-i.y);if(d<bd){bd=d;best=R}}
    if(best&&bd<=16)best.it.push(i);
  }
  for(const R of rows){
    const g=(a,b)=>R.it.filter(i=>i.x>=a&&i.x<b);
    const q=g(0,90).find(i=>/^\d+$/.test(i.s.trim()));
    const nm=g(90,295).sort((p,q)=>q.y-p.y);
    const ne=nm.find(i=>/Near Expiry/i.test(i.s));
    const name=cl(nm.filter(i=>i!==ne).map(i=>i.s).join(' '));
    const ds=rtl(g(400,495));
    const dn=ds.match(/مذخر\s*([^:#\d]+?)\s*[:#]/);
    const di=ds.match(/[A-Za-z]*\d{3,}/);
    r.items.push({name,qty:q?+q.s.trim():0,company:cl(g(295,400).map(i=>i.s).join(' ')),
      drugstore:dn?cl(dn[1]):'',drugstore_inv:di?di[0]:'',item_id:R.a.s.trim(),
      near_expiry:ne?cl(norm(ne.s).replace(/^Near Expiry/i,'').replace(/^[\s—–-]+/,'')):'',ok:false});
  }
  const ft=lines(its.filter(i=>i.y<lastY-16)).map(l=>rtl(l.it)).join(' ');
  const c=ft.match(/عدد\s*المواد\s*:\s*(\d+)/),t=ft.match(/إجمالي\s*الكميات\s*:\s*(\d+)/);
  r.expCount=c?+c[1]:null;r.expTotal=t?+t[1]:null;
  return r;
}

function groupOrders(pages){
  const out=[];let cur=null;
  for(const p of pages){
    if(cur&&p.inv&&p.inv===cur.inv&&p.pn>1){
      cur.items.push(...p.items);cur.pages.push(p);
    }else{
      cur={...p,items:[...p.items],pages:[p],warn:[]};out.push(cur);
    }
  }
  const seen={};
  for(const o of out){
    const w=o.warn,last=o.pages[o.pages.length-1];
    const sum=o.items.reduce((s,x)=>s+x.qty,0),n=o.items.length;
    if(o.pt>1&&o.pages.length<o.pt)w.push(`ورقة ناقصة: وُجد ${o.pages.length} من ${o.pt}`);
    if(o.pages.length>1){const sc=o.pages.reduce((s,p)=>s+(p.expCount||0),0),st=o.pages.reduce((s,p)=>s+(p.expTotal||0),0);
      const okLast=n===last.expCount&&sum===last.expTotal,okSum=n===sc&&sum===st;
      if(!okLast&&!okSum)w.push(`عدد المواد (${n}) أو الكميات (${sum}) لا يطابق المطبوع`)}
    else if(o.expCount!==n||o.expTotal!==sum)w.push(`المستخرج: ${n} مواد، ${sum} كمية. المطبوع: ${o.expCount} مواد، ${o.expTotal} كمية`);
    if(!o.inv)w.push('رقم القائمة غير مقروء');
    if(!o.cust)w.push('اسم العميل غير مقروء');
    if(!o.address)w.push('العنوان غير مقروء');
    if(!n)w.push('لا توجد مواد');
    if(o.items.some(x=>!x.name||!x.qty))w.push('مادة بلا اسم أو كمية');
    if(o.inv){if(seen[o.inv]){o.dupFile=true;w.push('رقم القائمة مكرر داخل الملف')}seen[o.inv]=1}
  }
  return out;
}
const api={parsePage,groupOrders};
if(typeof module!=='undefined')module.exports=api;else root.PDFParse=api;
})(typeof window!=='undefined'?window:globalThis);
