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
  let sdk, loading = false, busy = false, dirty = false, cached = {}, key = '';
  // Las preferencias explícitas se conservan por navegador e identidad de suscripción.
  // getTags() informa la copia del SDK; no equivale a consultar el servidor.
  const diagnostico = document.createElement('p');
  diagnostico.className = 'muted';
  diagnostico.style.cssText = 'font-size:13px;overflow-wrap:anywhere';
  diagnostico.hidden = true;
  status.after(diagnostico);
  const comprobar = document.createElement('button');
  comprobar.type = 'button'; comprobar.textContent = 'Comprobar estado'; comprobar.hidden = true;
  const copiar = document.createElement('button');
  copiar.type = 'button'; copiar.textContent = 'Copiar diagnóstico'; copiar.hidden = true;
  diagnostico.after(comprobar,copiar);
  boxes.forEach(b => b.disabled = true);
  // El permiso del navegador no sustituye el registro real del dispositivo.
  const subscription = () => sdk?.User.PushSubscription;
  const registered = () => Boolean(typeof Notification !== 'undefined' && Notification.permission === 'granted' && subscription()?.optedIn && subscription()?.id && subscription()?.token);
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
  const prefKeys = ['jst','ntsb','accidentes','incidentes','informes','otros'];
  const validPair = v => ['ninguna','general','comercial','ambas'].includes(v);
  const validOther = v => ['ninguna','novedades','efemerides','ambas'].includes(v) || (typeof v === 'string' && /^v2-\d{1,3}$/.test(v) && Number(v.slice(3)) >= 4 && Number(v.slice(3)) < 128);
  function cleanTags(raw) {
    const result = {};
    for(const k of prefKeys) {
      const v = raw?.[k];
      if(k === 'otros' ? validOther(v) : ['jst','ntsb'].includes(k) ? validPair(v) : ['si','no'].includes(v)) result[k] = v;
    }
    return result;
  }
  const complete = value => prefKeys.every(k => Object.hasOwn(value,k));
  const matches = (a,b) => complete(a) && complete(b) && prefKeys.every(k => a[k] === b[k]);
  const identity = () => ({subscriptionId: subscription()?.id || '', userId: sdk?.User.onesignalId || ''});
  function loadLocal() {
    if(!key || !registered()) return null;
    try {
      const item = JSON.parse(localStorage.getItem(key) || 'null');
      if(!item || !complete(cleanTags(item.tags))) return null;
      const current = identity();
      const same = current.userId && item.userId
        ? current.userId === item.userId
        : current.subscriptionId && current.subscriptionId === item.subscriptionId;
      if(!same) return null;
      return {tags: cleanTags(item.tags), explicit: item.explicit === true};
    } catch { return null; }
  }
  function saveLocal(value, explicit) {
    if(!key || !registered() || !complete(cleanTags(value))) return false;
    try { localStorage.setItem(key,JSON.stringify({...identity(),tags:value,explicit,savedAt:new Date().toISOString()})); return true; }
    catch { return false; }
  }
  async function readTags() {
    try { cached = cleanTags(await sdk.User.getTags()); return true; }
    catch { cached = {}; return false; }
  }
  const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
  async function verifyLocalCopy(desired) {
    for(let i=0;i<8;i++) {
      if(await readTags() && matches(cached,desired)) return true;
      if(i<7) await sleep(350);
    }
    return false;
  }
  async function savePreferences(desired) {
    const persisted = saveLocal(desired,true);
    try {
      await sdk.User.addTags(desired);
      dirty = false;
      const same = await verifyLocalCopy(desired);
      if(same) return persisted ? 'Preferencias guardadas en este navegador; coinciden con la copia de OneSignal.' : 'La copia de OneSignal coincide; el navegador no permitió guardar un respaldo local.';
      return persisted ? 'Elección conservada en este navegador. OneSignal aún no refleja todas las preferencias; comprobá el estado.' : 'No se pudieron verificar las preferencias; intentá nuevamente.';
    } catch {
      dirty = true;
      return persisted ? 'Elección conservada en este navegador; no se pudo sincronizar con OneSignal.' : 'No se pudieron guardar las preferencias.';
    }
  }
  async function recoverPreferences() {
    const ok = await readTags();
    if(!registered() || dirty) return;
    const local = loadLocal();
    if(complete(cached)) {
      if(local?.explicit && !matches(local.tags,cached)) {
        restore(local.tags);
        return 'La elección guardada y la copia de OneSignal difieren. Revisalas y tocá Guardar preferencias para sincronizarlas.';
      }
      restore(cached);
      if(!local || (!local.explicit && !matches(local.tags,cached))) saveLocal(cached,false);
      return;
    }
    // No confundir las casillas predeterminadas con una selección real de un suscriptor.
    boxes.forEach(b => b.checked = false);
    if(local) {
      restore(local.tags);
      if(local.explicit && ok) {
        // Solo reparar campos ausentes, y nunca modificar preferencias remotas
        // existentes ni activar una suscripción que esté desactivada.
        const conflicts = Object.keys(cached).some(k => cached[k] !== local.tags[k]);
        if(!conflicts) {
          const missing = Object.fromEntries(prefKeys.filter(k=>!Object.hasOwn(cached,k)).map(k=>[k,local.tags[k]]));
          try {
            await sdk.User.addTags(missing);
            if(await verifyLocalCopy(local.tags)) return 'Preferencias recuperadas de tu elección guardada; coinciden con la copia de OneSignal.';
          } catch { /* El respaldo local sigue disponible. */ }
        }
      }
      return 'Se recuperó tu elección local, pero la copia de OneSignal está incompleta. Revisá y guardá nuevamente.';
    }
    restore(cached);
    return 'La suscripción está activa, pero no se recuperaron todas las preferencias. Elegí las categorías y guardalas.';
  }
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
    boxes.forEach(b => b.disabled = !sdk || busy);
    comprobar.hidden = !sdk;
    copiar.hidden = !sdk;
    comprobar.disabled = !sdk || busy;
    copiar.disabled = !sdk || busy;
    diagnostico.hidden = !sdk;
    if(sdk) {
      const permiso = typeof Notification !== 'undefined' ? Notification.permission : 'desconocido';
      const local = loadLocal();
      const estado = !subscribed ? 'sin suscripción activa' : complete(cached)
        ? (matches(cached,tags()) ? 'coinciden con OneSignal (copia del SDK)' : 'difieren de las elegidas en pantalla')
        : 'no verificadas o incompletas';
      diagnostico.textContent = 'Permiso: '+permiso+' · Suscripción: '+(subscribed?'activa':'no activa')+
        ' · Preferencias: '+estado+' · Respaldo local: '+(local?'disponible':'no disponible')+
        ' · Accidentes en el SDK: '+(cached.accidentes === 'si'?'sí':cached.accidentes === 'no'?'no':'sin dato')+
        (dirty?' · Cambios sin guardar':'')+'.';
    }
    if(message) status.textContent = message;
    else if(Notification.permission === 'denied') status.textContent = 'Permiso bloqueado. Habilitá las notificaciones en los ajustes del navegador o del celular.';
    else if(subscribed && matches(cached,tags())) status.textContent = 'Notificaciones activadas y preferencias recuperadas en este dispositivo.';
    else if(subscribed) status.textContent = 'Notificaciones activadas; revisá y guardá las preferencias si no coinciden.';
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
      key = 'bitacora.push.preferencias.v1:'+config.appId;
      window.OneSignalDeferred = window.OneSignalDeferred || [];
      await new Promise((resolve,reject) => {
        const timer = setTimeout(() => reject(new Error('tiempo de espera')),20000);
        window.OneSignalDeferred.push(async OneSignal => {
          try {
            await OneSignal.init({appId:config.appId, safari_web_id:'web.onesignal.auto.67c39979-7446-4274-a748-fcdf2406257a', serviceWorkerPath:new URL('./js/OneSignalSDKWorker.js',location.href).pathname,serviceWorkerParam:{scope:new URL('./js/',location.href).pathname},notifyButton:{enable:false},welcomeNotification:{disable:true},promptOptions:{slidedown:{prompts:[{type:'push',autoPrompt:false}]}}});
            sdk = OneSignal;
            sdk.User.PushSubscription.addEventListener('change', async () => {
              if(busy) return;
              busy=true;
              try {refresh(await recoverPreferences());}
              finally {busy=false;refresh(status.textContent);}
            });
            clearTimeout(timer); resolve();
          } catch(error) { clearTimeout(timer); sdk=undefined; reject(error); }
        });
        const script = document.createElement('script');
        script.src = 'https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.page.js';
        script.async = true;
        script.onerror = () => {clearTimeout(timer);reject(new Error('SDK'));};
        document.head.append(script);
      });
      busy=true;
      const message=await recoverPreferences();
      busy=false;
      refresh(message);
    } catch(error) {busy=false;status.textContent='No se pudo conectar con el servicio de avisos. Volvé a cargar la página para intentar nuevamente.';console.warn('Bitácora push:',error);}
  }
  activar.addEventListener('click', async () => {
    if(!boxes.some(b=>b.checked)) {status.textContent='Seleccioná al menos una categoría.';return;}
    busy=true;refresh('Esperando autorización del dispositivo…');
    try {
      await sdk.User.PushSubscription.optIn();
      for(let i=0;i<60 && Notification.permission==='granted' && !registered();i++) await new Promise(r=>setTimeout(r,500));
      if(registered()) { const message=await savePreferences(tags()); refresh('Notificaciones activadas. '+message); }
      else if(Notification.permission==='granted') refresh('Permiso habilitado, pero OneSignal aún no confirmó el registro. Volvé a cargar y probá otra vez.');
      else refresh('No se autorizó la suscripción. Revisá los permisos del dispositivo.');
    } catch { refresh('No se pudo activar la suscripción. Revisá la conexión y los permisos.'); }
    finally {busy=false;refresh(status.textContent);}
  });
  guardar.addEventListener('click',async()=>{
    if(!boxes.some(b=>b.checked)) {status.textContent='Seleccioná una categoría o desactivá los avisos.';return;}
    busy=true;refresh('Guardando preferencias…');
    try {refresh(await savePreferences(tags()));}
    catch {refresh('No se pudieron guardar las preferencias. Intentá nuevamente.');}
    finally {busy=false;refresh(status.textContent);}
  });
  desactivar.addEventListener('click',async()=>{
    busy=true;refresh('Desactivando…');
    try {await sdk.User.PushSubscription.optOut();refresh('Notificaciones desactivadas en este dispositivo.');}
    catch {refresh('No se pudo desactivar. Revisá la conexión o los permisos del navegador.');}
    finally {busy=false;refresh(status.textContent);}
  });
  boxes.forEach(box=>box.addEventListener('change',()=>{dirty=true;refresh('Cambios sin guardar.');}));
  comprobar.addEventListener('click',async()=>{
    busy=true;
    refresh('Comprobando estado…');
    try {refresh(await recoverPreferences());}
    finally {busy=false;refresh(status.textContent);}
  });
  copiar.addEventListener('click',async()=>{
    // Identificador pseudónimo de suscripción, solo a pedido del propio usuario.
    // No se muestran tokens ni claves ni se transmite nada a terceros.
    const result = diagnostico.textContent+'\nID de suscripción: '+(subscription()?.id || 'no disponible');
    try { await navigator.clipboard.writeText(result); refresh('Diagnóstico copiado. Podés compartirlo para revisar este dispositivo.'); }
    catch { diagnostico.textContent = result; }
  });
  panel.addEventListener('toggle',()=>{if(panel.open)start();});
  const abrirDesdeEnlace = () => { if(location.hash === '#notificaciones') panel.open = true; };
  window.addEventListener('hashchange',abrirDesdeEnlace);
  abrirDesdeEnlace();
  if(panel.open)start();
})();
