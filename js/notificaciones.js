(() => {
  'use strict';
  const panel = document.querySelector('#notificaciones');
  if (!panel) return;
  const status = panel.querySelector('[role=status]');
  const activar = panel.querySelector('[data-activar]');
  const desactivar = panel.querySelector('[data-desactivar]');
  const guardar = panel.querySelector('[data-guardar]');
  const boxes = [...panel.querySelectorAll('input[type=checkbox]')];
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let sdk, loading = false, busy = false;
  // El permiso del navegador no sustituye el registro real del dispositivo.
  const subscription = () => sdk?.User.PushSubscription;
  const registered = () => Boolean(subscription()?.optedIn && subscription()?.id && subscription()?.token);
  // Mostrar solamente las acciones disponibles para el estado actual.
  guardar.hidden = true;
  desactivar.hidden = true;

  const selected = k => boxes.find(b => b.name === k).checked;
  const set = (k, value) => { boxes.find(b => b.name === k).checked = value; };
  const pair = (a,b,x,y) => selected(a) ? (selected(b) ? 'ambas' : x) : (selected(b) ? y : 'ninguna');
  // OneSignal Free admite seis etiquetas. Codificamos las nuevas opciones
  // junto con las dos preferencias históricas, sin agregar una séptima etiqueta.
  const temasOtros = ['novedades','efemerides','sitios-normativa','sitios-ais','sitios-seguridad','sitios-formacion','sitios-nuevos'];
  const otherTag = () => {
    const mask = temasOtros.reduce((n,k,i) => n | (selected(k) ? 1 << i : 0), 0);
    return mask < 4 ? ['ninguna','novedades','efemerides','ambas'][mask] : 'v2-' + mask;
  };
  const tags = () => ({
    jst: pair('jst-general','jst-comercial','general','comercial'),
    ntsb: pair('ntsb-general','ntsb-comercial','general','comercial'),
    accidentes: selected('accidentes') ? 'si' : 'no',
    incidentes: selected('incidentes') ? 'si' : 'no',
    informes: selected('informes') ? 'si' : 'no',
    otros: otherTag()
  });
  function restore(data) {
    if (!data) return;
    for (const fuente of ['jst','ntsb']) if (data[fuente]) {
      for (const categoria of ['general','comercial']) set(fuente+'-'+categoria, [categoria,'ambas'].includes(data[fuente]));
    }
    for (const k of ['accidentes','incidentes','informes']) if (data[k]) set(k,data[k]==='si');
    if(data.otros) {
      const match = /^v2-(\d{1,3})$/.exec(data.otros);
      const mask = match ? Number(match[1]) : ['ninguna','novedades','efemerides','ambas'].indexOf(data.otros);
      if(mask >= 0 && mask < (1 << temasOtros.length)) temasOtros.forEach((k,i)=>set(k, Boolean(mask & (1 << i))));
    }
  }
  function refresh(message) {
    const subscribed = registered();
    activar.hidden = subscribed;
    guardar.hidden = !subscribed;
    desactivar.hidden = !subscribed;
    activar.disabled = !sdk || busy || subscribed || Notification.permission === 'denied';
    desactivar.disabled = !sdk || busy || !subscribed;
    guardar.disabled = !sdk || busy || !subscribed;
    if(message) status.textContent = message;
    else if(Notification.permission === 'denied') status.textContent = 'Permiso bloqueado. Habilitá las notificaciones en los ajustes del navegador o del celular.';
    else if(subscribed) status.textContent = 'Notificaciones activadas en este dispositivo.';
    else if(Notification.permission === 'granted') status.textContent = 'Permiso habilitado. Falta completar el registro del dispositivo: tocá Activar avisos.';
    else status.textContent = 'Elegí las categorías y activá los avisos.';
  }
  async function start() {
    if (loading || sdk) return;
    loading = true;
    if (ios && !matchMedia('(display-mode: standalone)').matches && !navigator.standalone) {
      status.textContent = 'En iPhone/iPad, abrí la Bitácora en Safari, tocá Compartir → Agregar a inicio y abrí la aplicación instalada (iOS/iPadOS 16.4 o superior).';
      return;
    }
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      status.textContent = 'Este navegador no admite avisos push. Probá con un navegador compatible y actualizado.';
      return;
    }
    status.textContent = 'Comprobando disponibilidad…';
    try {
      const r = await fetch('./notificaciones-config.json', {cache:'no-store'});
      if(!r.ok) throw new Error('config');
      const config = await r.json();
      if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(config.appId || '')) {
        status.textContent = 'El servicio de avisos todavía no está vinculado. La Bitácora sigue actualizándose normalmente.';
        return;
      }
      window.OneSignalDeferred = window.OneSignalDeferred || [];
      await new Promise((resolve,reject) => {
        const timer = setTimeout(() => reject(new Error('tiempo de espera')),20000);
        window.OneSignalDeferred.push(async OneSignal => {
          try {
            await OneSignal.init({appId:config.appId, safari_web_id:'web.onesignal.auto.67c39979-7446-4274-a748-fcdf2406257a', serviceWorkerPath:new URL('./js/OneSignalSDKWorker.js',location.href).pathname,serviceWorkerParam:{scope:new URL('./js/',location.href).pathname},notifyButton:{enable:false},welcomeNotification:{disable:true},promptOptions:{slidedown:{prompts:[{type:'push',autoPrompt:false}]}}});
            sdk = OneSignal;
            sdk.User.PushSubscription.addEventListener('change', () => { if (!busy) refresh(); });
            try {restore(await sdk.User.getTags());} catch (error) {console.warn('Bitácora: no se recuperaron preferencias',error);}
            clearTimeout(timer); resolve();
          } catch(error) { clearTimeout(timer); sdk=undefined; reject(error); }
        });
        const script = document.createElement('script');
        script.src = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js';
        script.async = true;
        script.onerror = () => {clearTimeout(timer);reject(new Error('SDK'));};
        document.head.append(script);
      });
      refresh();
    } catch(error) {status.textContent='No se pudo conectar con el servicio de avisos. Volvé a cargar la página para intentar nuevamente.';console.warn('Bitácora push:',error);}
  }
  activar.addEventListener('click', async () => {
    if(!boxes.some(b=>b.checked)) {status.textContent='Seleccioná al menos una categoría.';return;}
    busy=true;refresh('Esperando autorización del dispositivo…');
    try {
      await sdk.User.PushSubscription.optIn();
      for(let i=0;i<60 && Notification.permission==='granted' && !registered();i++) await new Promise(r=>setTimeout(r,500));
      if(registered()) { await sdk.User.addTags(tags()); refresh('Notificaciones activadas.'); }
      else if(Notification.permission==='granted') refresh('Permiso habilitado, pero OneSignal aún no confirmó el registro. Volvé a cargar y probá otra vez.');
      else refresh('No se autorizó la suscripción. Revisá los permisos del dispositivo.');
    } catch { refresh('No se pudo activar la suscripción. Revisá la conexión y los permisos.'); }
    finally {busy=false;refresh(status.textContent);}
  });
  guardar.addEventListener('click',async()=>{
    if(!boxes.some(b=>b.checked)) {status.textContent='Seleccioná una categoría o desactivá los avisos.';return;}
    busy=true;refresh('Guardando preferencias…');
    try {await sdk.User.addTags(tags());refresh('Preferencias guardadas en este dispositivo.');}
    catch {refresh('No se pudieron guardar las preferencias. Intentá nuevamente.');}
    finally {busy=false;refresh(status.textContent);}
  });
  desactivar.addEventListener('click',async()=>{
    busy=true;refresh('Desactivando…');
    try {await sdk.User.PushSubscription.optOut();refresh('Notificaciones desactivadas en este dispositivo.');}
    catch {refresh('No se pudo desactivar. Revisá la conexión o los permisos del navegador.');}
    finally {busy=false;refresh(status.textContent);}
  });
  panel.addEventListener('toggle',()=>{if(panel.open)start();});
  const abrirDesdeEnlace = () => { if(location.hash === '#notificaciones') panel.open = true; };
  window.addEventListener('hashchange',abrirDesdeEnlace);
  abrirDesdeEnlace();
  if(panel.open)start();
})();
