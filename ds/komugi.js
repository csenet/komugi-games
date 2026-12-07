/* Komugi Design System runtime v1
   <script src="../ds/komugi.js" data-nav="tl"></script> を <head> に置く（defer しない）。
   - html[data-theme] を light / dark に決める（保存値 > OS 設定）
   - data-nav="tl|tr|bl|br|inline|none" で「広場へ戻る + テーマ切替」ナビを差し込む
     inline のときは data-mount="#selector" の中に入れる（data-prepend で先頭に）
   - data-compact：幅 600px 以下では「←」だけにする（狭いトップバー用）
   - data-home="../" で広場への相対パス（既定 ../）
   - テーマが変わると window に "k-theme" イベント（detail: "light"|"dark"）
*/
(function(){
  var KEY="komugi-theme";
  var me=document.currentScript;
  var root=document.documentElement;
  var mq=window.matchMedia?matchMedia("(prefers-color-scheme: dark)"):null;
  function pref(){try{return localStorage.getItem(KEY)||"auto"}catch(e){return "auto"}}
  function resolve(p){return p==="light"||p==="dark"?p:(mq&&mq.matches?"dark":"light")}
  function apply(){
    var t=resolve(pref());
    if(root.getAttribute("data-theme")!==t){root.setAttribute("data-theme",t);
      try{window.dispatchEvent(new CustomEvent("k-theme",{detail:t}))}catch(e){}}
    var b=document.querySelector(".k-nav .k-theme-btn");
    if(b){var p=pref();b.textContent=p==="auto"?"🌗":p==="dark"?"🌙":"☀️";
      b.title="テーマ: "+(p==="auto"?"自動（端末に合わせる）":p==="dark"?"ダーク":"ライト")+"（押すと切替）";
      b.setAttribute("aria-label",b.title)}
  }
  function cycle(){var p=pref(),n=p==="auto"?"light":p==="light"?"dark":"auto";try{localStorage.setItem(KEY,n)}catch(e){}apply()}
  apply();
  if(mq){(mq.addEventListener?mq.addEventListener("change",apply):mq.addListener(apply))}
  window.addEventListener("storage",function(e){if(e.key===KEY)apply()});
  window.KDS={theme:function(){return root.getAttribute("data-theme")},cycle:cycle,apply:apply};

  var pos=me&&me.getAttribute("data-nav")||"tl";
  if(pos==="none")return;
  var home=me&&me.getAttribute("data-home")||"../";
  function mount(){
    if(document.querySelector(".k-nav[data-k-main]"))return;
    var n=document.createElement("nav");n.className="k-nav";n.setAttribute("data-k-main","");n.setAttribute("data-pos",pos);n.setAttribute("aria-label","サイト");
    if(me.hasAttribute("data-compact"))n.setAttribute("data-compact","");
    if(home!=="-"){var a=document.createElement("a");a.href=home;a.title="広場へ戻る";a.setAttribute("aria-label","広場へ戻る");a.innerHTML='← <span class="k-nav-label">広場</span>';n.appendChild(a)}
    var b=document.createElement("button");b.type="button";b.className="k-theme-btn";b.onclick=cycle;n.appendChild(b);
    var host=pos==="inline"&&me.getAttribute("data-mount")?document.querySelector(me.getAttribute("data-mount")):null;
    var h=host||document.body;
    if(me.hasAttribute("data-prepend"))h.insertBefore(n,h.firstChild);else h.appendChild(n);apply();
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",mount);else mount();
})();
