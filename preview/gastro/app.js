'use strict';
const roomId=new URLSearchParams(location.search).get('room'),integrated=!!roomId;const moderation=new URLSearchParams(location.search).get('mode')==='review';let publicView=new URLSearchParams(location.search).get('mode')==='public';let csrf='';let topupKey=crypto.randomUUID();
const $=s=>document.querySelector(s), app=$('#app'), dialog=$('#dialog');
let activityEpoch=0, lastOrderSync=0, orderHistoryOpen=false;
let state, view=new URLSearchParams(location.search).get('view')==='operator'?'operator':'guest', tab='menu', placeCategory='Alle', category='Alle', menuQuery='', table='', cart={}, key=crypto.randomUUID(), busy=false;
const currencyFormat=new Intl.NumberFormat('de-DE',{style:'currency',currency:'EUR'});
const euro=n=>currencyFormat.format(n/100);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const paths={search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2 5.5 5 5',explore:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm4 5-3 5-5 3 3-5 5-3Z',cafe:'M4 5h12v9a5 5 0 0 1-10 0V5m10 1h2a3 3 0 0 1 0 6h-2M3 21h16',night:'M3 4h18l-9 10L3 4Zm9 10v7m-4 0h8',culture:'m3 8 9-5 9 5H3Zm3 3v7m6-7v7m6-7v7M3 21h18',park:'m12 2-6 8h3l-5 7h7v5m1-20 6 8h-3l5 7h-8',city:'M4 21V9h7v12m0-16h9v16M7 12v2m0 3v1m7-10h3m-3 4h3m-3 4h3M2 21h20',food:'M5 3v7m3-7v7m-6-7v7h6m-3 0v11M17 3c-4 4-4 9 0 9V3Zm0 9v9',order:'M5 3h14v18l-3-2-4 2-4-2-3 2V3Zm3 5h8m-8 4h8m-8 4h5',wallet:'M3 6h17v15H3V6Zm0 0 14-3v3m3 6h-6v5h6',chat:'M3 4h18v13H8l-5 4V4Zm4 5h10m-10 4h6',dessert:'M4 11h16v10H4V11Zm-1 5h18M7 11V8h10v3m-5-7v4',edit:'m4 16 12-12 4 4L8 20H4v-4Zm9-9 4 4',arrow:'M4 12h16m-6-6 6 6-6 6'};
const icon=n=>`<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[n]||paths.explore}"/></svg>`;
const emoji=c=>icon({'Drinks':'night','Kleine Küche':'food','Dessert':'dessert'}[c]||'food');

function sidebar(){const nav=(name,t,i)=>`<button data-route="${t}" class="${tab===t?'selected':''}">${icon(i)}<span>${name}</span>${icon('arrow')}</button>`;return `<div class="side-head"><span class="brand">link<span>UUp</span></span><button id="nav-close" aria-label="Navigation schließen">×</button></div><p class="side-caption">Dein Ort. Deine Menschen.</p><div class="side-profile"><span class="avatar">LU</span><div>Profil<small>${view==='operator'?'Gastgeber · '+esc(state.venue.name):'Gast'}</small></div></div><small class="side-label">${view==='operator'?'LOCATION VERWALTEN':'MEIN BESUCH'}</small>${view==='guest'?nav('Meine Bestellungen','orders','order')+nav('Guthaben','wallet','wallet'):nav('Bestellungen','menu','order')+nav('Einrichtung','setup','food')+nav('Betreiberpaket','plan','wallet')}<small class="side-label">AKTUELLE LOCATION</small><div class="side-venue">${icon('night')}<div>${esc(state.venue.name)}<small>Aktueller Ort</small></div></div>${view==='guest'?nav('Speisen & Getränke','menu','food'):''}<p class="side-note">${view==='guest'?'Bestellen und Guthaben nutzen – ohne Betreiberabo.':'Karte, Tische und Bestellungen gehören ausschließlich zu diesem Ort.'}</p>`}
function showNav(open){open=!!open&&!!$('#nav-close');const wasOpen=!$('#sidebar').hidden;$('#sidebar').hidden=!open;$('#nav-shade').hidden=!open;$('#nav-open').setAttribute('aria-expanded',String(open));$('#app').inert=open;document.querySelector('.top').inert=open;document.body.classList.toggle('nav-is-open',open);if(open)$('#nav-close').focus();else if(wasOpen)$('#nav-open').focus()}
document.addEventListener('keydown',e=>{if(e.key!=='Tab'||$('#sidebar').hidden)return;const items=[...$('#sidebar').querySelectorAll('button:not(:disabled),a[href]')];const first=items[0],last=items.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}});
const status=s=>({new:'Neu eingegangen',accepted:'Angenommen',preparing:'In Zubereitung',delivered:'Geliefert',cancelled:'Storniert',refunded:'Erstattet'}[s]||s);
const payment=s=>({simulated_reserved:'Reserviert',simulated_captured:'Verbucht',simulated_released:'Freigegeben',simulated_refunded:'Erstattet'}[s]||s);
let locationFix=null;
function orderAllowed(){return !!state?.orderingEnabled&&(!integrated||state.canOrder===true)}
function locateForOrder(){return new Promise((resolve,reject)=>{
 if(!navigator.geolocation)return reject(Error('Standort ist auf diesem Gerät nicht verfügbar.'));
 navigator.geolocation.getCurrentPosition(p=>{locationFix={latitude:p.coords.latitude,longitude:p.coords.longitude,accuracy:p.coords.accuracy,timestamp:p.timestamp};resolve(locationFix)},()=>{locationFix=null;reject(Error('Bitte Standortzugriff erlauben, um vor Ort zu bestellen.'))},{enableHighAccuracy:true,maximumAge:0,timeout:15000});
})}
function locationNotice(){if(!integrated||!state.orderingEnabled)return '';const messages={location_required:'Die Karte kannst du überall ansehen. Bestellen ist vor Ort möglich.',location_stale:'Bitte deinen aktuellen Standort erneut bestätigen.',location_inaccurate:'Dein Standort ist noch zu ungenau. Bitte erneut prüfen.',outside_location:'Du bist außerhalb des Bestellbereichs. Die Karte bleibt sichtbar.'};return `<div class="status-note location-status${state.canOrder?' is-ready':''}" role="status">${state.canOrder?'Du bist vor Ort · Bestellen ist freigeschaltet.':esc(messages[state.orderBlockedReason]||'Bestellen wird nach der Standortprüfung freigeschaltet.')}<button id="check-location" class="linkbtn">${state.canOrder?'Standort aktualisieren':'Standort prüfen'}</button></div>`}
async function api(action,data={},background=false){if(publicView&&action!=='state')throw Error('Zum Bestellen bitte anmelden und den Standort bestätigen.');const endpoint=integrated?'/backend/index.php?_mo=LinkUUp&_me='+(publicView?'GastroMenu':'GastroLocal')+'&_fmt=json&_ajax=1&room='+encodeURIComponent(roomId)+(moderation?'&moderation=1':''):'/api';const headers={'Content-Type':'application/json','X-Preview':'local'};if(integrated&&csrf)headers['X-Gastro-CSRF']=csrf;if(integrated&&action==='place')data={...data,position:await locateForOrder()};else if(integrated&&!publicView&&action==='state'&&locationFix)data={...data,position:locationFix};const options=integrated&&action==='state'&&!data.position?{credentials:'same-origin'}:{method:'POST',credentials:'same-origin',headers,body:JSON.stringify({action,...(!integrated?{role:view}:{}),...data})};const r=await fetch(endpoint,{...options,signal:AbortSignal.timeout(10000)});const raw=await r.json(),j=integrated?(raw.data??raw):raw;if(!r.ok||!j||j.error)throw Error(j?.error||'Anmeldung oder Zugriff auf diesen Ort erforderlich');if(integrated&&action==='state'){if(typeof j.canManage!=='boolean')throw Error('Anmeldung oder Zugriff auf diesen Ort erforderlich');if(!background){csrf=j.csrf;view=j.canModerate?'moderator':j.canManage?'operator':'guest';}}return j;}
function notice(s,warning=false){$('#notice').classList.toggle('is-warning',warning);/* A modal dialog covers everything outside it, so the message has to live inside while it is open. */(dialog.open?dialog:document.body).append($('#notice'));$('#notice').textContent=s;$('#notice').style.display='block';clearTimeout(notice.timer);notice.timer=setTimeout(()=>$('#notice').style.display='none',warning?5000:2700)}
async function run(fn){if(busy)return;busy=true;activityEpoch++;document.body.classList.add('busy');try{await fn()}catch(e){notice(e.name==='TimeoutError'?'Die Antwort dauert zu lange. Bitte den aktuellen Stand prüfen.':e instanceof TypeError?'Verbindung unterbrochen. Bitte den aktuellen Stand prüfen.':e.message.replaceAll('Testguthaben','Guthaben').replaceAll('Testbetrag','Betrag'),true)}finally{busy=false;document.body.classList.remove('busy')}}
function returnToLocation(){if(integrated&&parent!==window)parent.postMessage({type:'gastro-close'},location.origin);else if(roomId)location.href='/#!/location/'+encodeURIComponent(roomId);}
function renderRequestState(failed=false){
 app.innerHTML=`<section class="flow-state" aria-busy="${!failed}"><div class="flow-symbol" aria-hidden="true">${icon(failed?'chat':'food')}</div><small class="eyebrow">LinkUUp · Dein Betrieb</small><h1>${failed?'Gerade keine Verbindung':'Dein Bereich wird geladen'}</h1><p>${failed?'Der aktuelle Stand konnte nicht geladen werden. Versuche es erneut oder gehe zurück zum Ort.':'Wir rufen die aktuelle Karte und deinen verfügbaren Zugang ab.'}</p><div class="flow-actions">${failed?'<button id="request-retry" class="primary">Erneut laden</button>':'<span class="flow-loading" role="status">Einen Moment bitte …</span>'}<button id="request-return" class="backlink">Zurück zum Ort</button></div></section>`;
 $('#request-return').onclick=returnToLocation;
 $('#request-retry')?.addEventListener('click',()=>run(refresh));
}
async function refresh(){if(!state)renderRequestState();try{const next=await api('state');state=next;lastOrderSync=Date.now();pollError=false;if(Number(table)>state.tableCount)table='';render()}catch(e){if(!state)renderRequestState(true);throw e}}
function lines(){return Object.entries(cart).filter(([,n])=>n>0).map(([id,qty])=>({id,qty}))}
function total(){return lines().reduce((n,l)=>n+(state.menu.find(i=>i.id===l.id)?.priceCents||0)*l.qty,0)}
function count(){return lines().reduce((n,l)=>n+l.qty,0)}
function walletSummary(){const w=state.wallet;return w?`<div class="balance-strip"><span>Verfügbar <b>${euro(w.availableCents)}</b></span><span>Reserviert <b>${euro(w.reservedCents)}</b></span></div>`:''}
function walletPage(){return `<div class="wrap"><button class="backlink" data-tab="menu">← Zur Karte</button><h2>Guthaben</h2>${walletSummary()}<button class="primary" id="topup">Guthaben aufladen</button></div>`}
function openTopup(backToCheckout=false){open(`<h2>Guthaben aufladen</h2><p class="preview-note">Vorschau · keine echten Zahlungen</p><form id="topup-form"><div class="topup-amounts" role="group" aria-label="Betrag wählen">${[5,10,20,50,100].map(n=>`<button type="button" data-amount="${n},00" aria-pressed="${n===20}">${n} €</button>`).join('')}</div><label>Betrag in Euro<input id="topup-amount" inputmode="decimal" value="20,00" required></label><ul class="topup-methods" aria-label="Zahlungsarten">${['PayPal','Karte','Apple Pay','Google Pay','Überweisung'].map(n=>`<li>${n}<em>Kommt bald</em></li>`).join('')}</ul><button class="primary full">Guthaben hinzufügen</button></form>`);const mark=()=>document.querySelectorAll('[data-amount]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.amount===$('#topup-amount').value)));document.querySelectorAll('[data-amount]').forEach(b=>b.onclick=()=>{$('#topup-amount').value=b.dataset.amount;topupKey=crypto.randomUUID();mark()});$('#topup-amount').oninput=()=>{topupKey=crypto.randomUUID();mark()};$('#topup-form').onsubmit=e=>{e.preventDefault();run(async()=>{const value=$('#topup-amount').value.trim();if(!/^(0|[1-9][0-9]{0,3})([.,][0-9]{1,2})?$/.test(value))throw Error('Bitte einen Eurobetrag mit höchstens zwei Nachkommastellen eingeben');const [whole,fraction='']=value.replace(',','.').split('.');const cents=Number(whole)*100+Number(fraction.padEnd(2,'0'));await api('topup-test',{cents,key:topupKey});topupKey=crypto.randomUUID();await refresh();if(backToCheckout)open(cartHTML(true));else dialog.close();notice('Guthaben hinzugefügt')})}}
function tableActive(){
 return /^[1-9][0-9]?$/.test(table) && Number(table)<=state.tableCount;
}
function cartHTML(checkout=false){
 if(table && !tableActive())table='';
 if(checkout&&!count())return '<h2>Dein Warenkorb ist leer</h2><p>Wähle etwas aus der Karte.</p><button class="primary full" id="return-menu">Zurück zur Karte</button>';
 return `<div class="checkout-heading"><small>BESTELLUNG PRÜFEN</small><h2>Deine Auswahl</h2></div><p class="muted">${esc(state.venue.name)}<span data-cart-table>${table?' · Tisch '+esc(table):''}</span></p>${lines().length?lines().map(l=>{const i=state.menu.find(i=>i.id===l.id);if(!i)return '';return `<div class="cart-row"><div class="cart-line"><b>${esc(i.name)}</b><span>${euro(i.priceCents*l.qty)}</span></div><div class="qty"><button data-dec="${esc(l.id)}" aria-label="${esc(i.name)} entfernen">−</button><span>${l.qty}</span><button data-add="${esc(l.id)}" aria-label="${esc(i.name)} hinzufügen">+</button></div></div>`}).join(''):`<div class="empty">Such dir etwas Schönes aus.<br>Deine Auswahl erscheint hier.</div>`}<div class="total"><span>Gesamt</span><span>${euro(total())}</span></div>${walletSummary()}${checkout?`<label>Tischnummer<select id="table" required><option value="" ${table===''?'selected':''} disabled>Bitte deinen Tisch wählen</option>${Array.from({length:state.tableCount},(_,i)=>`<option value="${i+1}" ${String(i+1)===table?'selected':''}>Tisch ${i+1}</option>`).join('')}</select></label><div class="payment-summary"><span>Zahlungsart</span><b>Guthaben</b><span>Nach Reservierung verfügbar</span><b>${euro(Math.max(0,(state.wallet?.availableCents||0)-total()))}</b></div><p class="checkout-note">Der Betrag bleibt bis zur Lieferung reserviert.</p><p class="preview-note">Vorschau · keine echten Zahlungen</p>${state.wallet&&state.wallet.availableCents<total()?`<p class="status-note">Es fehlen ${euro(total()-state.wallet.availableCents)} Guthaben.</p><button id="checkout-topup" class="primary full">Guthaben aufladen</button>`:`<button class="primary full" id="submit-order" ${!tableActive()||!orderAllowed()?'disabled':''}>Für ${euro(total())} bestellen</button>`}`:`<button class="primary full" id="checkout" ${!count()||!orderAllowed()?'disabled':''}>Zum Warenkorb →</button>`}`}
function confirmMfaEnrollment(result){
 open(`<h2>Authenticator verbinden</h2><p>Diesen Einrichtungsschlüssel in deiner Authenticator-App als zeitbasierten Code hinterlegen. Nicht weitergeben.</p><code>${esc(result.enrollmentSecret)}</code><form id="mfa-confirm"><label>Sechsstelliger Code<input id="mfa-confirm-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label><button class="primary">Einrichtung bestätigen</button></form>`);
 $('#mfa-confirm').onsubmit=e=>{e.preventDefault();run(async()=>{const result=await api('mfa-confirm',{code:$('#mfa-confirm-code').value.trim()});open(`<h2>Wiederherstellungscodes sichern</h2><p>Diese Codes werden nur jetzt angezeigt. Jeder Code gilt einmal zusammen mit deinem Kontopasswort. Alte Codes sind ungültig. Bewahre sie getrennt von deinem Handy auf.</p><pre>${result.recoveryCodes.map(esc).join('\n')}</pre><button id="mfa-saved" class="primary">Sicher aufbewahrt</button>`);$('#mfa-saved').onclick=()=>{dialog.close();$('#dialog-body').textContent='';run(refresh);};});};
}
function moderator(){return `<div class="wrap operator-workspace"><div class="eyebrow">Admin · Kartenprüfung</div><h1>${esc(state.venue.name)}</h1><p class="muted">Korrekturen werden mit Begründung protokolliert. Bestellungen, Guthaben und Betreiberfreigabe bleiben getrennt.</p>${editor()}<details><summary>Letzte Kartenkorrekturen</summary>${(state.menuReviewHistory||[]).slice(-20).reverse().map(h=>`<p>Version ${h.revision} · ${esc(h.at)}<br>${esc(h.reason)}</p>`).join('')||'<p>Noch keine Admin-Korrektur.</p>'}</details></div>`}
function renderMfa(){
 $('#sidebar').innerHTML='';showNav(false);
 if(state.mfa.ready===false){app.innerHTML=`<section class="wrap operator-login"><div class="operator-lock" aria-hidden="true">◇</div><div class="eyebrow">${state.canModerate?'Kartenprüfung':'Mein Betrieb'}</div><h1>${esc(state.venue.name)}</h1><h2>Dein Zugang braucht noch einen Schritt</h2><p>${state.canModerate?'Die Kartenprüfung ist für dein Admin-Konto vorgesehen.':'Dein Betrieb ist freigeschaltet.'} Das LinkUUp-Team muss die sichere Anmeldung noch einrichten. Du brauchst keinen neuen Antrag.</p><p class="operator-login-note">Die Bearbeitung ist noch gesperrt. Eine veröffentlichte Karte bleibt für Gäste sichtbar.</p><p id="access-check-result" class="operator-login-note" role="status" aria-live="polite"></p><button id="mfa-retry" class="primary">Zugang erneut prüfen</button><button id="operator-return" class="backlink">Zurück zum Ort</button></section>`;$('#mfa-retry').onclick=()=>run(async()=>{const button=$('#mfa-retry'),result=$('#access-check-result');button.disabled=true;button.textContent='Zugang wird geprüft …';result.textContent='Der aktuelle Zugangsstatus wird abgefragt.';try{await refresh();const current=$('#access-check-result');if(current)current.textContent='Geprüft: Die sichere Anmeldung ist auf diesem Server noch nicht eingerichtet. Erneutes Klicken schaltet den Zugang nicht frei.';else notice('Zugangsstatus aktualisiert.')}catch(e){result.textContent='Die Prüfung ist fehlgeschlagen. Bitte versuche es erneut.';throw e}finally{if(button.isConnected){button.disabled=false;button.textContent='Zugang erneut prüfen'}}});$('#operator-return').onclick=returnToLocation;return;}
 app.innerHTML=`<section class="wrap setup-panel operator-login"><div class="operator-lock" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></svg></div><div class="eyebrow">${state.canModerate?'Kartenprüfung':'Mein Betrieb'}</div><h1>${esc(state.venue.name)}</h1><h2>${state.mfa.enabled?'Sicher anmelden':'Deinen Zugang absichern'}</h2><p class="muted">${state.canModerate?'Prüfe und korrigiere die Karte dieses Betriebs.':'Verwalte die Karte, Tische und Bestellungen deines Betriebs.'} Bestätige ihn für diese Sitzung – die Freigabe gilt 15 Minuten.</p><form id="mfa-form">${state.mfa.enabled?'<label>Authenticator-Code<input id="mfa-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label>':'<label>Kontopasswort<input id="mfa-password" type="password" autocomplete="current-password" required></label>'}<button class="primary">${state.mfa.enabled?'Bestätigen':'Einrichtung starten'}</button></form>${state.mfa.enabled?'<button id="mfa-recovery">Wiederherstellungscode verwenden</button>':''}<button id="operator-return" class="backlink">Zurück zum Ort</button></section>`;
 $('#operator-return').onclick=returnToLocation;
 $('#mfa-form').onsubmit=e=>{e.preventDefault();run(async()=>{
  if(state.mfa.enabled){await api('mfa-verify',{code:$('#mfa-code').value.trim()});await refresh();}
  else {const result=await api('mfa-begin',{password:$('#mfa-password').value});$('#mfa-password').value='';confirmMfaEnrollment(result);}
 });};
 $('#mfa-recovery')?.addEventListener('click',()=>{open('<h2>Zugriff wiederherstellen</h2><form id="mfa-recover"><label>Kontopasswort<input id="recovery-password" type="password" autocomplete="current-password" required></label><label>Einmaliger Wiederherstellungscode<input id="recovery-code" autocomplete="off" required maxlength="20"></label><label><input id="recovery-replace" type="checkbox" checked>Neuen Authenticator verbinden (z. B. bei Handyverlust)</label><button class="primary">Bestätigen</button></form>');$('#mfa-recover').onsubmit=e=>{e.preventDefault();run(async()=>{const result=await api('mfa-recover',{password:$('#recovery-password').value,code:$('#recovery-code').value.trim(),replace:$('#recovery-replace').checked});$('#dialog-body').textContent='';if(result.enrollmentSecret){confirmMfaEnrollment(result);}else{dialog.close();await refresh();notice('Zugriff wiederhergestellt. Andere Betreiberfreigaben wurden beendet.');}});};});
}
function focusSelector(el) {
 if(!el || !el.matches('button, input, select, summary')) return '';
 if(el.id) return '#'+CSS.escape(el.id);
 if(el.matches('summary')) return '.order-history summary';
 return ['tab','category','add','dec','transition','target','chat','edit']
  .filter(name=>el.dataset[name]).map(name=>'[data-'+name+'="'+CSS.escape(el.dataset[name])+'"]').join('');
}
let lastPanel='', dialogOrigin='';
function render(){
 const active=app.contains(document.activeElement)?focusSelector(document.activeElement):'';
 const oldScroll=app.querySelector('.category')?.scrollLeft||0;
 const listOffset=document.body.scrollTop;
 const historyOpen=app.querySelector('.order-history')?.open;
 if(historyOpen!==undefined&&lastPanel===view+':'+tab)orderHistoryOpen=historyOpen;
 const panel=view+':'+tab;
 const switched=lastPanel && lastPanel!==panel;
 // A table-count warning belongs to setup. It must not cover an order action.
 if(switched && lastPanel==='operator:tables' && !dialog.open){
  clearTimeout(notice.timer);
  $('#notice').style.display='none';
 }
 lastPanel=panel;
 updateContent();
 const categories=app.querySelector('.category');
 if(categories){
  categories.scrollLeft=oldScroll;
  if(!switched&&listOffset)document.body.scrollTop=listOffset;
 }
 const wrap=app.querySelector('.wrap');
 if(switched&&wrap){
  document.body.scrollTop=0;
  wrap.classList.add('panel-entry');
  window.scrollTo(0,0);
 }
 const target=(active&&app.querySelector(active))||(switched&&app.querySelector('nav .active'));
 if(!dialog.open&&target)target.focus({preventScroll:true});
 app.querySelectorAll('nav [data-tab]').forEach(b=>b.setAttribute('aria-current',b.classList.contains('active')?'page':'false'));
 document.querySelectorAll('[data-view], [data-category]').forEach(b=>b.setAttribute('aria-pressed',String(b.classList.contains('active'))));
}
function updateContent(){if(state.readOnly){$('#sidebar').innerHTML='';showNav(false);app.innerHTML=publicCard();$('#card-return').onclick=returnToLocation;$('#enter-ordering')?.addEventListener('click',()=>run(async()=>{publicView=false;try{await refresh()}catch(e){publicView=true;throw e}}));return;}if(state.canModerate&&state.mfa?.verified){$('#sidebar').innerHTML='';showNav(false);app.innerHTML=moderator();bind();return;}if(integrated&&(state.canManage||state.canModerate)&&state.mfa&&!state.mfa.verified){renderMfa();return;}document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===view));app.innerHTML=view==='guest'?(tab==='wallet'?walletPage():guest()):operator();$('#sidebar').innerHTML=sidebar();bind();$('#nav-close').onclick=()=>showNav(false);if(orderView())app.querySelector('nav')?.insertAdjacentHTML('afterend','<p class="muted" id="order-sync" role="status"></p>');syncLabel()}
function publicCard(){
 if(!state.menuPublished)return `<section class="flow-state"><div class="flow-symbol" aria-hidden="true">${icon('food')}</div><small class="eyebrow">${esc(state.venue.name)}</small><h1>Die Karte ist noch nicht da.</h1><p>Sobald der Betrieb seine Speisen und Getränke veröffentlicht, findest du sie direkt hier.</p><div class="flow-note">Eine fehlende Karte sagt nichts über die Öffnungszeiten des Betriebs aus.</div><button id="card-return" class="primary">Zurück zum Ort</button></section>`;
 return `<div class="wrap public-menu"><header class="menu-heading studio-title"><small>${esc(state.venue.name)}</small><h1>Speisen & Getränke</h1><p class="muted">In Ruhe entdecken. Vor Ort bestellen.</p></header>${state.menu.map(i=>`<article class="dish"><div class="dish-art" aria-hidden="true">${emoji(i.category)}</div><div><small class="dish-category">${esc(i.category)}</small><h3>${esc(i.name)}</h3><p>${esc(i.description)}</p><small class="allergen">${esc(i.allergens)}</small>${i.available?'':'<small>Momentan nicht verfügbar</small>'}</div><strong class="price">${euro(i.priceCents)}</strong></article>`).join('')}<footer class="public-menu-footer"><p>${state.orderingEnabled?'Zum Bestellen bitte anmelden und deinen Standort bestätigen.':'Die Karte ist sichtbar. Digitale Bestellungen sind noch nicht freigegeben.'}</p>${state.orderingEnabled?'<button id="enter-ordering" class="primary">Vor Ort bestellen</button>':''}<button id="card-return" class="backlink">Zurück zum Ort</button></footer></div>`;
}
function dishList(){return state.menu.filter(i=>(category==='Alle'||i.category===category)&&(!menuQuery||(i.name+' '+i.description).toLocaleLowerCase('de').includes(menuQuery.toLocaleLowerCase('de')))).map(i=>`<article class="dish"><div class="dish-art" aria-hidden="true">${emoji(i.category)}</div><div><h3>${esc(i.name)}</h3><p>${esc(i.description)}</p><span class="price">${euro(i.priceCents)}</span><small class="allergen">${esc(i.allergens)}</small></div><button class="add${cart[i.id]?' is-chosen':''}" data-add="${esc(i.id)}" aria-label="${esc(i.name)} hinzufügen" ${!i.available||!orderAllowed()?'disabled':''}>${i.available?(cart[i.id]||'+'):'–'}</button></article>`).join('')||'<p class="empty-order">Keine passenden Artikel. Bitte Suchbegriff oder Kategorie ändern.</p>'}
function guest(){
 const hidden=state.menuPublished===false;
 const unavailable='<section class="flow-state"><h2>Die Karte ist zurzeit ausgeblendet.</h2><p>Unter „Meine Bestellungen“ siehst du weiterhin deine Aufträge.</p><button id="refresh-menu">Karte aktualisieren</button></section>';
 return `<div class="wrap"><header class="menu-heading studio-title"><small>${esc(state.venue.name)}</small><h1>Speisen & Getränke</h1></header><div class="service-context"><span>Service am Tisch</span><button id="choose-table">${table?'Tisch '+esc(table):'Tisch wählen'} <span aria-hidden="true">⌄</span></button></div><nav class="tabs" aria-label="Bereiche des Betriebs"><button data-tab="menu" class="${tab==='menu'?'active':''}">Karte</button><button data-tab="orders" class="${tab==='orders'?'active':''}">Meine Bestellungen</button>${state.wallet?`<button data-tab="wallet" class="${tab==='wallet'?'active':''}">Guthaben</button>`:''}</nav>${locationNotice()}${!state.orderingEnabled&&!hidden?'<div class="status-note">Bestellungen sind derzeit pausiert. Vorhandene Bestellungen kannst du weiterhin verfolgen.</div>':''}${tab==='orders'?myOrders():hidden?unavailable:`<div class="menu-layout"><section><label class="menu-search">${icon('search')}<input id="menu-query" type="search" placeholder="Speisen oder Getränke suchen" aria-label="Karte durchsuchen" value="${esc(menuQuery)}"></label><div class="category" aria-label="Kategorien">${['Alle',...new Set(state.menu.map(i=>i.category))].map(c=>`<button data-category="${esc(c)}" class="${category===c?'active':''}">${c==='Alle'?icon('explore'):emoji(c)}<span>${esc(c)}</span></button>`).join('')}</div><div class="section-title"><h2>${category==='Alle'?'Unsere Karte':esc(category)}</h2><small>Frisch ausgewählt</small></div><div id="dishes">${dishList()}</div></section><aside class="cart">${cartHTML()}</aside></div>${count()&&orderAllowed()?`<button class="mobile-cart" id="mobile-checkout"><span><b>${count()} Artikel · Warenkorb</b><small>Deine Auswahl ansehen</small></span><b>${euro(total())} →</b></button>`:''}`}</div>`}
function orderProgress(o){const stages=[['new','Eingegangen'],['accepted','Bestätigt'],['preparing','In Arbeit'],['delivered','Serviert']];const at=stages.findIndex(([s])=>s===o.status);if(at<0)return '';return `<ol class="order-progress" aria-label="Bestellfortschritt">${stages.map(([s,label],i)=>`<li class="${i<=at?'reached':''}" ${i===at?'aria-current="step"':''}><span>${i<at?'✓':i+1}</span><small>${label}</small></li>`).join('')}</ol>`}
function receipt(o){return `<article class="receipt" data-status="${esc(o.status)}"><div class="receipt-label">DEINE BESTELLUNG · #${esc(o.id.slice(0,6))}</div><div class="ticket-head"><h2>Tisch ${esc(o.table)}</h2><span class="badge">${esc(status(o.status))}</span></div>${orderProgress(o)}<div class="receipt-items">${o.items.map(i=>`<div><span>${i.qty} × ${esc(i.name)}</span><b>${euro(i.unitCents*i.qty)}</b></div>`).join('')}</div><div class="total"><span>${euro(o.totalCents)}</span><small>${esc(payment(o.payment))}</small></div><button data-chat="${esc(o.id)}" class="receipt-contact">Nachricht an den Service ${icon('chat')}</button></article>`}
const queueMessages={de:{heading:'Offene Bestellungen',sequence:'Älteste zuerst · neue Bestellungen unten',empty:'Alles erledigt.',arrival:'Neue Bestellungen erscheinen hier automatisch.',closed:'Abgeschlossene Bestellungen',served:'Serviert bestätigen',cancel:'Bestellung stornieren'},en:{heading:'Open orders',sequence:'Oldest first · new orders at the bottom',empty:'All done.',arrival:'New orders appear here automatically.',closed:'Completed orders',served:'Confirm served',cancel:'Cancel order'}};
function queueText(key){return queueMessages[document.documentElement.lang.startsWith('en')?'en':'de'][key]}
// Order queue: server creation time, stable input order for ties and legacy records.
function chronologicalOrders(orders){return orders.map((order,index)=>({order,index,time:Date.parse(order.created)||0})).sort((a,b)=>a.time-b.time||a.index-b.index).map(row=>row.order)}
const dateFormat=new Intl.DateTimeFormat(document.documentElement.lang||'de',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
function orderTime(o){const time=Date.parse(o.created);return Number.isFinite(time)?dateFormat.format(time):''}

// Keep live orders visible. Avoid building hundreds of invisible receipts every time the queue changes.
const historyBatch=20;
let historyLimit=historyBatch;
function historyRows(orders,card){
 if(!orderHistoryOpen)return '';
 const remaining=orders.length-historyLimit;
 const label=document.documentElement.lang.startsWith('en')?'Show older orders':'Ältere Bestellungen anzeigen';
 const more=remaining>0?`<button type="button" class="linkbtn" id="load-history">${label} (+${Math.min(remaining,historyBatch)})</button>`:'';
 return orders.slice(-historyLimit).reverse().map(card).join('')+more;
}
function bindHistory(){
 const history=app.querySelector('.order-history');
 if(!history)return;
 history.addEventListener('toggle',()=>{
  if(!history.isConnected||orderHistoryOpen===history.open)return;
  orderHistoryOpen=history.open;
  if(!history.open)historyLimit=historyBatch;
  render();
 });
 history.querySelector('#load-history')?.addEventListener('click',()=>{
  const offset=historyLimit;
  historyLimit+=historyBatch;
  render();
  const next=app.querySelectorAll('.order-history article')[offset];
  next?.querySelector('button')?.focus({preventScroll:true});
 });
}
function myOrders(){const orders=chronologicalOrders(state.orders),active=orders.filter(o=>['new','accepted','preparing'].includes(o.status)),history=orders.filter(o=>!['new','accepted','preparing'].includes(o.status));return active.map(receipt).join('')+(history.length?`<details class="order-history" ${orderHistoryOpen?'open':''}><summary>Frühere Bestellungen <span>${history.length}</span></summary>${historyRows(history,receipt)}</details>`:'')+(!orders.length?'<div class="empty-order">Noch keine Bestellung.<br>Wähle etwas aus der Karte.</div>':'')}
function operator(){return `<div class="wrap operator-workspace"><div class="board-header studio-title"><div><div class="eyebrow">Verwaltung</div><h1>${esc(state.venue.name)}</h1></div></div><nav class="operator-tabs" aria-label="Verwaltung"><button data-tab="menu" class="${tab==='menu'?'active':''}">Bestellungen</button><button data-tab="setup" class="${['setup','editor','tables'].includes(tab)?'active':''}">Karte & Tische</button><button data-tab="plan" class="${tab==='plan'?'active':''}">Betreiberpaket</button></nav>${tab==='setup'?setup():tab==='editor'?'<button class="backlink" data-tab="setup">← Einrichtung</button>'+editor():tab==='tables'?'<button class="backlink" data-tab="setup">← Einrichtung</button>'+tables():tab==='plan'?plan():board()}</div>`}
function setup(){const ready=state.menuReady&&state.tablesReady&&state.menu.some(i=>i.available);return `<section class="setup-panel"><div class="eyebrow">Nur für ${esc(state.venue.name)}</div><h2>In drei Schritten startklar.</h2><p class="muted">Speichere deinen Fortschritt. Du entscheidest, wann Gäste bestellen können.</p><div class="setup-step"><span class="step-mark">${state.menuReady?'✓':'1'}</span><div><h3>Karte vorbereiten</h3><p>${state.menuReady?state.menu.length+' Artikel gespeichert':'Speisen, Getränke und Preise eintragen'}</p></div><button data-tab="editor">Karte bearbeiten</button></div><div class="publication"><p>${state.menuPublished?'Deine Karte ist sichtbar. Bestellen bleibt eine eigene Freigabe.':'Veröffentliche deine Karte auch ohne Tischbestellungen.'}</p><button id="publish-menu" ${!state.menuPublished&&!state.menuReady?'disabled':''}>${state.menuPublished?'Karte ausblenden und Bestellungen pausieren':'Karte sichtbar machen'}</button></div><div class="setup-step"><span class="step-mark">${state.tablesReady?'✓':'2'}</span><div><h3>Tische einrichten</h3><p>${state.tablesReady?state.tableCount+' feste Tischnummern aktiv':'20 Tische vorgeschlagen · noch bestätigen'}</p></div><button data-tab="tables">Tische verwalten</button></div><div class="setup-step"><span class="step-mark">${state.orderingEnabled?'✓':'3'}</span><div><h3>Bestellungen freigeben</h3><p>${state.orderingEnabled?'Gäste können bestellen.':'Gäste können noch nicht bestellen.'}</p></div><span class="badge ${state.orderingEnabled?'green':''}">${state.orderingEnabled?'Aktiv':'Pausiert'}</span></div><div class="publication"><p>${state.orderingEnabled?'Pausieren stoppt neue Bestellungen. Offene Aufträge bleiben erhalten.':'Erst nach deiner Freigabe ist die Bestellfunktion für Gäste verfügbar.'}</p><button id="publish" class="primary" ${!state.orderingEnabled&&!ready?'disabled':''}>${state.orderingEnabled?'Neue Bestellungen pausieren':'Bestellungen jetzt freigeben'}</button></div></section>`}
function board(){const orders=chronologicalOrders(state.orders),active=orders.filter(o=>['new','accepted','preparing'].includes(o.status)),closed=orders.filter(o=>!['new','accepted','preparing'].includes(o.status));return `<div class="service-status"><span class="badge ${state.orderingEnabled?'green':'paused'}">${state.orderingEnabled?'Bestellungen aktiv':'Bestellungen pausiert'}</span><button data-tab="setup" class="linkbtn">Zur Einrichtung →</button></div><div class="stats"><div><b>${state.orders.filter(o=>['new','accepted','preparing'].includes(o.status)).length}</b><small>Offene Bestellungen</small></div><div><b>${euro(state.orders.filter(o=>o.payment==='simulated_captured').reduce((s,o)=>s+o.totalCents,0))}</b><small>Verbucht</small></div><div><b>${state.orders.filter(o=>o.payment==='simulated_captured').length}</b><small>Bezahlt · Simulation</small></div><div><b>${state.orders.filter(o=>o.status==='delivered').length}</b><small>Ausgeliefert</small></div></div><section class="order-queue" aria-label="Offene Bestellungen"><div class="queue-heading"><h2>${queueText('heading')} <span>${active.length}</span></h2><p>${queueText('sequence')}</p></div>${active.map(ticket).join('')||`<div class="empty-order">${queueText('empty')}<br>${queueText('arrival')}</div>`}</section>${closed.length?`<details id="operator-history" class="order-history" ${orderHistoryOpen?'open':''}><summary>${queueText('closed')} <span>${closed.length}</span></summary>${historyRows(closed,ticket)}</details>`:''}<button class="linkbtn" id="reload">Aktualisieren ↻</button>`}
function ticket(o){const next={new:['accepted','Annehmen'],accepted:['preparing','Zubereitung starten'],preparing:['delivered',queueText('served')],delivered:['refunded','Erstatten']}[o.status];return `<article class="ticket queue-ticket" data-status="${esc(o.status)}" data-order-id="${esc(o.id)}"><div class="ticket-head"><div><strong>Tisch ${esc(o.table)}</strong><small>#${esc(o.id.slice(0,6))}${orderTime(o)?' · '+esc(orderTime(o)):''}</small></div><span class="badge">${esc(status(o.status))}</span></div><ul>${o.items.map(i=>`<li><b>${i.qty}×</b><span>${esc(i.name)}</span><strong>${euro(i.unitCents*i.qty)}</strong></li>`).join('')}</ul><div class="ticket-total"><span>Gesamt<small>${esc(payment(o.payment))}</small></span><strong>${euro(o.totalCents)}</strong></div><div class="ticket-actions">${next?`<button class="primary" data-transition="${esc(o.id)}" data-target="${next[0]}">${next[1]}</button>`:''}<button data-chat="${esc(o.id)}">Nachricht</button></div>${['new','accepted','preparing'].includes(o.status)?`<button class="linkbtn" data-transition="${esc(o.id)}" data-target="cancelled">${queueText('cancel')}</button>`:''}</article>`}
function editor(){return `<section class="table-card"><div class="section-title"><div><h2>${state.canModerate?'Karte prüfen und korrigieren':'Deine digitale Karte'}</h2><p class="muted">Preise und Verfügbarkeit direkt bearbeiten.</p></div><span class="badge">${state.menu.length} Artikel</span></div><div class="toolbar"><button class="primary" id="new-item">+ Artikel hinzufügen</button>${state.canModerate?'':'<button id="import">CSV importieren</button>'}<button id="export">CSV-Vorlage</button></div>${state.menu.map(i=>`<div class="edit-row"><div><h3>${esc(i.name)}</h3><small>${esc(i.category)} · ${esc(i.allergens)}</small></div><b>${euro(i.priceCents)}</b><span class="badge ${i.available?'green':''}">${i.available?'Verfügbar':'Pausiert'}</span><button data-edit="${esc(i.id)}">Ändern</button></div>`).join('')}</section>`}
function tables(){return `<section class="table-card"><div class="section-title"><div><h2>Tische verwalten</h2><p class="muted">Nur für ${esc(state.venue.name)}</p></div><span class="badge">${state.tableCount} aktiv</span></div><form id="tables-form"><label>Aktive Tische (1–99)<input id="table-count" type="number" min="1" max="99" value="${state.tableCount}" required></label><p class="muted">Die Nummern bleiben fest. Weniger Tische deaktiviert die höheren Nummern; Bestellhistorien bleiben erhalten.</p><button class="primary">Tischanzahl speichern</button></form><div class="table-grid">${Array.from({length:state.tableCount},(_,i)=>`<span>${icon('food')}<b>Tisch ${i+1}</b></span>`).join('')}</div><small>Offene Bestellungen verhindern das Deaktivieren des betroffenen Tisches.</small></section>`}
function plan(){return `<div class="wallet"><article><span class="badge">Betreiberpaket · in Vorbereitung</span><h2>Dein Ort.<br>Dein Service.</h2><ul><li>Karte deines Betriebs pflegen</li><li>Tische einrichten</li><li>Bestellungen erhalten und bearbeiten</li><li>Mit deinen Gästen schreiben</li></ul><p>Nur für bestätigte Betreiber des jeweiligen Betriebs. Ein Paket überträgt keine Rechte auf andere Betriebe.</p><p>Preis und Vertragsmodell werden noch festgelegt. Aktuell ist kein Abo buchbar.</p><button disabled>Beauftragung noch nicht verfügbar</button></article></div>`}
/* The headline names the window. When its content changes, the keyboard stays on the same button or goes to the new headline. */
function open(html){
 if(!dialog.open)dialogOrigin=focusSelector(document.activeElement);
 clearTimeout(notice.timer);
 $('#notice').style.display='none';
const body=$('#dialog-body'),was=dialog.open,from=was&&document.activeElement,before=$('#dialog-title')?.textContent;let same='';if(from&&from.id)same='#'+from.id;else if(from&&from.dataset)for(const name of ['add','dec'])if(from.dataset[name])same=`[data-${name}="${CSS.escape(from.dataset[name])}"]`;
 body.innerHTML=html;const title=$('#dialog-body h2');if(title){title.id='dialog-title';title.tabIndex=-1}if(!was){dialog.showModal();body.scrollTop=0;tellHost()}syncLabel();bindDialog();
 if(was){if(title&&title.textContent!==before){body.scrollTop=0;title.focus({preventScroll:true})}else((same&&$('#dialog-body '+same))||title)?.focus({preventScroll:true})}}
/* The app hides its own close button while a window is open in here. */
function tellHost(){if(integrated&&parent!==window)parent.postMessage({type:'gastro-dialog',open:dialog.open},location.origin)}
document.addEventListener('click',e=>{if(e.detail&&!dialog.open){dialog.style.setProperty('--tap-x',e.clientX+'px');dialog.style.setProperty('--tap-y',e.clientY+'px')}},true);
function changeOrder(button) {
 const {transition:id,target}=button.dataset;
 const item=state.orders.find(o=>o.id===id);
 if(!item||busy)return;
 const dangerous=target==='refunded'||target==='cancelled';
 const execute=()=>run(async()=>{
  await api('transition',{id,target});
  if(dangerous)dialog.close();
  await refresh();
  const ticket=app.querySelector('[data-order-id="'+CSS.escape(id)+'"]');
  const next=ticket?.querySelector('button')||app.querySelector('.order-history summary');
  next?.focus({preventScroll:true});
 });
 if(!dangerous)return execute();
 const refund=target==='refunded';
 const label=refund?'Betrag erstatten':'Bestellung stornieren';
 open(`<h2>${label}?</h2><p>Tisch ${esc(item.table)} · ${euro(item.totalCents)} · #${esc(id.slice(0,6))}</p>
   <div class="decision"><button class="primary" id="keep-order">Zurück</button>
   <button id="confirm-transition">${label}</button></div>`);
 $('#keep-order').onclick=()=>dialog.close();
 $('#confirm-transition').onclick=execute;
 $('#keep-order').focus();
}
function switchTab(target){
 if(busy)return;
 const previous=tab;
 if(target!=='orders' && target!=='wallet' && target!=='menu'){
  tab=target;render();return;
 }
 return run(async()=>{
  tab=target;
  try {await refresh()}
  catch(error){tab=previous;throw error}
 });
}
function bind(){
 $('#refresh-menu')?.addEventListener('click',()=>run(refresh));
 bindHistory();
 $('#publish-menu')?.addEventListener('click',()=>run(async()=>{await api('menu-publication',{enabled:!state.menuPublished,revision:state.revision});await refresh();notice(state.menuPublished?'Karte veröffentlicht':'Karte ausgeblendet; neue Bestellungen pausiert')}));$('#check-location')?.addEventListener('click',()=>run(async()=>{await locateForOrder();await refresh()}));$('#choose-table')?.addEventListener('click',()=>{open(`<h2>Dein Tisch</h2><p>Bitte die Nummer an deinem Tisch auswählen.</p><form id="choose-table-form"><label>Tischnummer<select id="choose-table-value" required><option value="" disabled ${table?'':'selected'}>Tisch wählen</option>${Array.from({length:state.tableCount},(_,i)=>`<option value="${i+1}" ${table===String(i+1)?'selected':''}>Tisch ${i+1}</option>`).join('')}</select></label><button class="primary full">Tisch übernehmen</button></form>`);$('#choose-table-form').onsubmit=e=>{e.preventDefault();table=$('#choose-table-value').value;key=crypto.randomUUID();dialog.close();render()}});$('#menu-query')?.addEventListener('input',e=>{menuQuery=e.target.value;const dishes=$('#dishes');dishes.innerHTML=dishList();bindShared(dishes)});$('#topup')?.addEventListener('click',()=>openTopup(false));$('#publish')?.addEventListener('click',()=>run(async()=>{await api('publication',{enabled:!state.orderingEnabled,revision:state.revision});await refresh();notice(state.orderingEnabled?'Bestellungen freigegeben':'Neue Bestellungen pausiert')}));$('#tables-form')?.addEventListener('submit',e=>{e.preventDefault();run(async()=>{await api('save-tables',{count:Number($('#table-count').value),revision:state.revision});await refresh();notice('Tische gespeichert')})});document.querySelectorAll('[data-route]').forEach(b=>b.onclick=()=>{tab=b.dataset.route;showNav(false);run(refresh);window.scrollTo(0,0)});document.querySelectorAll('[data-place]').forEach(b=>b.onclick=()=>{placeCategory=b.dataset.place;render()});$('#place-search')?.addEventListener('input',e=>{const q=e.target.value.trim().toLowerCase(),card=$('.discovery-card');card.hidden=!['Alle','Nachtleben','Kultur','Universitäten'].includes(placeCategory)||(!!q&&!card.textContent.toLowerCase().includes(q));$('#search-count').textContent=card.hidden?'Kein Beispielort gefunden':'1 Beispielort'});document.querySelectorAll('[data-tab]').forEach(b=>b.onclick=()=>switchTab(b.dataset.tab));document.querySelectorAll('[data-category]').forEach(b=>b.onclick=()=>{category=b.dataset.category;render()});bindShared(app);$('#checkout')?.addEventListener('click',()=>open(cartHTML(true)));$('#mobile-checkout')?.addEventListener('click',()=>open(cartHTML(true)));$('#reload')?.addEventListener('click',()=>run(refresh));document.querySelectorAll('[data-transition]').forEach(b=>b.onclick=()=>changeOrder(b));document.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>edit(state.menu.find(i=>i.id===b.dataset.edit)));$('#new-item')?.addEventListener('click',()=>edit());if(integrated){$('#export')?.remove();}$('#import')?.addEventListener('click',importMenu);$('#export')?.addEventListener('click',()=>{const a=document.createElement('a');a.href='/template.csv';a.download='linkuup-karte.csv';a.click()})}
function bindShared(root){root.querySelectorAll('[data-add]').forEach(b=>b.onclick=()=>{const id=b.dataset.add;if(!orderAllowed())return notice('Bestellen ist nur vor Ort möglich');if((cart[id]||0)>=20)return notice('Maximal 20 pro Artikel');cart[id]=(cart[id]||0)+1;key=crypto.randomUUID();render();if(dialog.open)open(cartHTML(true))});root.querySelectorAll('[data-dec]').forEach(b=>b.onclick=()=>{cart[b.dataset.dec]=Math.max(0,(cart[b.dataset.dec]||0)-1);key=crypto.randomUUID();render();if(dialog.open)open(cartHTML(true))});root.querySelectorAll('[data-chat]').forEach(b=>b.onclick=()=>chat(b.dataset.chat))}
function bindDialog(){
 $('#return-menu')?.addEventListener('click',()=>dialog.close());
 $('#checkout-topup')?.addEventListener('click',()=>openTopup(true));bindShared(dialog);$('#table')?.addEventListener('input',e=>{$('#notice').style.display='none';table=e.target.value;key=crypto.randomUUID();
  const caption=dialog.querySelector('[data-cart-table]');
  if(caption)caption.textContent=tableActive()?' · Tisch '+table:'';
  const submit=$('#submit-order');
  if(submit)submit.disabled=!tableActive()||!orderAllowed();
 });$('#submit-order')?.addEventListener('click',()=>run(async()=>{if(!count()||!orderAllowed())return;if(!tableActive()||$('#table').value!==table){$('#table').focus();throw Error('Bitte deinen Tisch wählen')}try{await api('place',{key,table:$('#table').value,lines:lines(),expectedTotal:total()})}catch(e){if(/Preise haben sich geändert|Artikel oder Menge nicht verfügbar|Tisch ist nicht aktiv|Bestellungen sind derzeit pausiert|Nicht genügend Testguthaben/.test(e.message)){state=await api('state');for(const id of Object.keys(cart)){if(!state.menu.some(i=>i.id===id&&i.available))delete cart[id]}if(Number(table)>state.tableCount)table='';key=crypto.randomUUID();render();open(cartHTML(true));notice('Bitte Auswahl, Tisch und Guthaben prüfen.');return}throw e;}cart={};key=crypto.randomUUID();dialog.close();tab='orders';await refresh();notice('Bestellung eingegangen')}))}
function menuRows(){return state.menu.map(i=>({...i,price:(i.priceCents/100).toFixed(2)}))}
function edit(item){const i=item||{id:'item-'+Date.now(),name:'',category:'Drinks',description:'',allergens:'',priceCents:0,available:true};open(`<h2>${item?'Artikel bearbeiten':'Neuer Artikel'}</h2><form id="edit-form"><label>Name<input name="name" maxlength="120" value="${esc(i.name)}" required></label><label>Kategorie<input name="category" value="${esc(i.category)}" required></label><label>Beschreibung<textarea name="description" maxlength="300">${esc(i.description)}</textarea></label><label>Preis in Euro<input name="price" inputmode="decimal" value="${(i.priceCents/100).toFixed(2)}" required></label><label>Allergene / Zusatzstoffe<input name="allergens" value="${esc(i.allergens)}" placeholder="z. B. Milch, Gluten"></label><label><input type="checkbox" name="available" ${i.available?'checked':''}>Verfügbar</label>${state.canModerate?'<label>Korrektur begründen<textarea name="reason" minlength="5" maxlength="1000" required></textarea></label>':''}<button class="primary full">Artikel speichern</button></form>`);$('#edit-form').onsubmit=e=>{e.preventDefault();run(async()=>{const f=new FormData(e.target),row={id:i.id,...Object.fromEntries(f),available:f.has('available')};const rows=menuRows();const n=rows.findIndex(x=>x.id===i.id);if(n<0)rows.push(row);else rows[n]=row;await api('save-menu',{rows,revision:state.revision,...(state.canModerate?{reason:f.get('reason')}: {})});dialog.close();await refresh();notice('Karte gespeichert')})}}
function importMenu(){open('<h2>Karte importieren</h2><p>CSV mit Semikolon: id;name;category;description;allergens;price;available. Maximal 100 Artikel, 128 KB. Der Import ersetzt die Karte erst nach deiner Bestätigung.</p><label>Datei auswählen<input id="csv" type="file" accept=".csv,text/csv"></label><div id="import-result"></div>');$('#csv').onchange=()=>run(async()=>{const file=$('#csv').files[0];if(!file)return;if(file.size>131072)throw Error('Datei ist zu groß');const data=await api('preview-import',{csv:await file.text()});$('#import-result').innerHTML=`<div class="status-note">${data.rows.length} Artikel geprüft. Deine vorhandene Karte wird ersetzt.</div>${data.rows.slice(0,5).map(i=>`<p>${esc(i.name)} · ${euro(i.priceCents)}</p>`).join('')}<button class="primary full" id="confirm-import">Karte mit ${data.rows.length} ${data.rows.length===1?'Artikel':'Artikeln'} ersetzen</button>`;$('#confirm-import').onclick=()=>run(async()=>{await api('save-menu',{rows:data.rows.map(i=>({...i,price:(i.priceCents/100).toFixed(2)})),revision:state.revision});dialog.close();await refresh();notice('Import übernommen')})})}
const conversationVersions=new WeakMap();
function paintConversation(form,order,forceEnd=false) {
 const log=form.previousElementSibling;
 const signature=JSON.stringify(order.messages);
 const version=conversationVersions.get(log);
 if(version===signature)return;
 const atEnd=log.scrollHeight-log.scrollTop-log.clientHeight<12;
 const render=m=>`<div class="chat-bubble ${m.role===view?'mine':''}"><small>${m.role==='guest'?'Gast':'Service'}</small>${esc(m.text)}</div>`;
 const prior=JSON.parse(version||'[]');
 const append=prior.length>0&&prior.length<=order.messages.length
   &&JSON.stringify(order.messages.slice(0,prior.length))===version;
 if(append)log.insertAdjacentHTML('beforeend',order.messages.slice(prior.length).map(render).join(''));
 else log.innerHTML=order.messages.map(render).join('')||'<p>Noch keine Nachrichten.</p>';
 conversationVersions.set(log,signature);
 if(atEnd||forceEnd)log.scrollTop=log.scrollHeight;
}
function chat(id){
 const order=state.orders.find(x=>x.id===id);
 if(!order)return;
 open(`<h2>Bestellung · Tisch ${esc(order.table)}</h2>
  <p>Nur Gast und Service. <span id="chat-sync" role="status">Abruf alle 5 Sekunden.</span></p>
  <div class="order-conversation" role="log" aria-label="Nachrichten zur Bestellung" tabindex="0"></div>
  <form id="message-form" data-order="${esc(id)}"><label>Nachricht<textarea id="message" maxlength="1000" required></textarea></label>
  <button class="primary full">Senden</button></form>`);
 const form=$('#message-form'),input=form.querySelector('textarea');
 paintConversation(form,order,true);
 form.onsubmit=e=>{
  e.preventDefault();
  const text=input.value;
  if(!text.trim())return;
  run(async()=>{
   await api('message',{id,text});
   if(!dialog.open||!form.isConnected)return;
   if(input.value===text)input.value='';
   const latest=await api('state',{},true);
   if(!dialog.open||!form.isConnected)return;
   updateConversation(form,latest);
  });
 };
}

$('.close').onclick=()=>dialog.close();document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>run(async()=>{view=b.dataset.view;tab='menu';orderHistoryOpen=false;historyLimit=historyBatch;history.replaceState(null,'','?view='+view);await refresh()}));run(refresh);

$('#nav-open').onclick=()=>showNav($('#sidebar').hidden);$('#nav-shade').onclick=()=>showNav(false);document.addEventListener('keydown',e=>{if(e.key==='Escape')showNav(false)});

if(integrated){document.querySelectorAll('[data-view]').forEach(b=>b.remove());document.body.classList.add('local-integrated');}

let hostVisible=true;
window.addEventListener('message',e=>{if(!integrated||e.origin!==location.origin||e.source!==parent)return;if(e.data?.type==='gastro-visibility')hostVisible=e.data.visible===true;if(e.data?.type==='gastro-refresh'){hostVisible=true;run(refresh)}});

// Automatic order refresh: bounded, read-only, and independent of user mutations.
let pollPending=false, pollStopped=false, pollError=false;
function orderView(){return (view==='operator'&&tab==='menu')||(view==='guest'&&tab==='orders')}
function openConversation(){
 return dialog.open && dialog.querySelector ? dialog.querySelector('#message-form') : null;
}
function canPoll(){
 const publicMenu=integrated && state?.readOnly===true && view==='guest' && tab==='menu';
 return !!state && (typeof hostVisible==='undefined'||hostVisible) &&
   (dialog.open ? !!openConversation() : orderView()||publicMenu) &&
   !document.hidden && !document.body?.classList.contains('nav-is-open') && !busy && !pollStopped;
}
function updateConversation(form,next){
 const order=next.orders?.find(o=>o.id===form.dataset.order);
 if(!order||(integrated&&(next.mfa?.verified===false||next.canManage!==(view==='operator')))){
  dialog.close();
  notice('Bestellung nicht mehr verfügbar.',true);
  return;
 }
 // Only refresh the log. The page and text field are untouched until the dialog closes.
 paintConversation(form,order);
 $('#chat-sync').textContent='Abruf alle 5 Sekunden.';
}
const syncMessages={de:{error:'Aktualisierung fehlgeschlagen – neuer Versuch in 5 Sekunden.',paused:'Aktualisierung während des Dialogs pausiert.',automatic:'Automatische Aktualisierung alle 5 Sekunden.',last:'Letzter Abruf'},en:{error:'Refresh failed – retrying in 5 seconds.',paused:'Refresh paused while the dialog is open.',automatic:'Automatically refreshed every 5 seconds.',last:'Last fetched'}};
function syncLabel(){const el=$('#order-sync');if(!el)return;const lang=document.documentElement.lang.startsWith('en')?'en':'de',texts=syncMessages[lang];el.textContent=texts[pollError?'error':dialog.open?'paused':'automatic']+(lastOrderSync?' '+texts.last+': '+new Date(lastOrderSync).toLocaleTimeString(lang)+'.':'')}
async function pollOrders(){
 if(pollPending||!canPoll())return;
 pollPending=true;
 const epoch=activityEpoch, oldView=view, oldTab=tab, form=openConversation();
 try{
  const next=await api('state',{},true);
  if(!canPoll()||epoch!==activityEpoch||view!==oldView||tab!==oldTab||form!==openConversation())return;
  if(form){updateConversation(form,next);return;}
  const recoveringCard=pollError&&state.readOnly;
  pollError=false;lastOrderSync=Date.now();
  const known=view==='operator'?new Set(state.orders?.map(o=>o.id)):null;
  const newOrder=known&&next.orders?.some(o=>o.status==='new'&&!known.has(o.id));
  const changed=JSON.stringify(next)!==JSON.stringify(state);
  if(integrated){csrf=next.csrf;view=next.canManage?'operator':'guest'}
  state=next;
  if(view==='guest' && Number(table)>next.tableCount)table='';
  if(newOrder)notice('Neue Bestellung eingegangen');
  if(changed||recoveringCard){
   const focused=document.activeElement;
   const attrs=['id','data-transition','data-target','data-tab','data-chat'];
   const selector=focused&&attrs.filter(a=>focused.hasAttribute(a)).map(a=>'['+a+'="'+CSS.escape(focused.getAttribute(a))+'"]').join('');
   render();
   if(selector)$(selector)?.focus({preventScroll:true});
  }
  syncLabel();
 }catch(e){
  if(epoch===activityEpoch&&view===oldView&&tab===oldTab&&form===openConversation()){
   if(form)$('#chat-sync').textContent='Abruf fehlgeschlagen. Neuer Versuch in 5 Sekunden.';
   else {
    pollError=true;
    if(state.readOnly){
     const enter=$('#enter-ordering');
     if(enter)enter.disabled=true;
     const hint=$('.public-menu-footer p');
     if(hint)hint.textContent=syncMessages.de.error;
    }
    syncLabel();
   }
  }
 }
 finally{pollPending=false}
}
const orderPollTimer=setInterval(pollOrders,5000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)pollOrders()});
dialog.addEventListener('close',()=>{tellHost();if(!dialog.open){
  $('#dialog-body').textContent='';
  if($('#notice').parentNode===dialog)$('#notice').style.display='none';
  if(document.activeElement===document.body){
   const back=dialogOrigin&&$(dialogOrigin);
   (back||app.querySelector('nav .active'))?.focus({preventScroll:true});
  }
 }syncLabel();pollOrders()});
window.addEventListener('pagehide',()=>{pollStopped=true});
window.addEventListener('pageshow',()=>{pollStopped=false;pollOrders()});
