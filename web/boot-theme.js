/* Applies the remembered palette and light/dark mode before first paint
   (classic script: the Tauri CSP forbids inline scripts). Mirrors ui/theme.js. */
(function(){
  var root=document.documentElement,theme='aurora',choice='auto',light=false;
  var ids=['aurora','ocean','rose','sage','amber','lavender','ice','graphite'];
  try{
    var t=localStorage.getItem('mnemosyne.theme'),m=localStorage.getItem('mnemosyne.mode');
    if(ids.indexOf(t)>=0)theme=t;if(m==='light'||m==='dark'||m==='auto')choice=m;
  }catch(e){}
  try{light=window.matchMedia('(prefers-color-scheme: light)').matches;}catch(e){}
  root.setAttribute('data-theme',theme);
  root.setAttribute('data-mode',choice==='auto'?(light?'light':'dark'):choice);
})();
