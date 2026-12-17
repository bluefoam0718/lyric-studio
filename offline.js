(() => {
  const label = document.getElementById("cacheStatus");
  const install = document.getElementById("install");
  function status(text, ok=false) {
    label.textContent = text;
    label.classList.toggle("ready",ok);
  }
  if (location.protocol === "file:") {
    status("本地便携版 · 离线可用",true);
    return;
  }
  if (!isSecureContext || !navigator.serviceWorker) {
    status("离线安装需 HTTPS 或本机服务"); return;
  }
  addEventListener("beforeinstallprompt", e=>{
    e.preventDefault();
    install.hidden = false;
    install.onclick = async()=>{ install.hidden=true; await e.prompt(); };
  });
  function ready() {
    status(navigator.onLine ? "离线资源已就绪" : "离线使用中",true);
  }
  status("首次缓存中 · 请保持打开");
  navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"}).then(reg=>{
    const worker=reg.installing || reg.waiting;
    if (worker) worker.addEventListener("statechange",()=>{
      if(worker.state==="redundant") status("缓存未完成，联网后刷新重试");
    });
    if (reg.waiting) status("新版已就绪，关闭全部窗口后重开",true);
    return navigator.serviceWorker.ready;
  }).then(async reg=>{
    if (reg.waiting) return;
    const channel = new MessageChannel();
    channel.port1.onmessage = ({data})=>{
      if (!data) return status("离线资源缺失，联网后刷新修复");
      ready();
      addEventListener("online",ready); addEventListener("offline",ready);
    };
    reg.active.postMessage("check", [channel.port2]);
  }).catch(()=>status("离线缓存失败，请检查存储空间后刷新"));
})();
