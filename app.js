(function(){
'use strict';
var cfg=window.WO_CONFIG,$=function(i){return document.getElementById(i)};
var sb,user=null,mem=null,grp=null,map,chan=null,tick=null,histLayer,placeLayer,started=false,tab=null,authMode='login';
var members={},pos={},markers={},places=[],events=[],inside={};
var watchId=null,sharing=false,wake=null,fitted=false,lastPush=0,lastHist=null,lastPos=null;
var COLORS=['#1d5fd0','#1f8a4c','#c0392b','#b36b00','#8e44ad','#0e8a8a','#d6336c','#5d6d7e'];
var picks={jSw:COLORS[1],gSw:COLORS[0],pfSw:COLORS[0]};

function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function show(id,on){$(id).classList.toggle('hidden',!on)}
function col(c){return /^#[0-9a-f]{6}$/i.test(c)?c:'#1d5fd0'}
function dist(a,b){var R=6371000,r=Math.PI/180,x=(b.lat-a.lat)*r,y=(b.lon-a.lon)*r,h=Math.sin(x/2)*Math.sin(x/2)+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin(y/2)*Math.sin(y/2);return 2*R*Math.asin(Math.sqrt(h))}
function fmtD(m){return m<1000?Math.round(m)+' m':(m/1000).toFixed(1)+' km'}
function ago(t){var s=Math.max(0,(Date.now()-new Date(t).getTime())/1000);if(s<60)return 'gerade eben';if(s<3600)return 'vor '+Math.round(s/60)+' Min.';if(s<86400)return 'vor '+Math.round(s/3600)+' Std.';return 'vor '+Math.round(s/86400)+' Tg.'}
function msg(id,t,ok){var e=$(id);e.textContent=t||'';e.classList.toggle('ok',!!ok);show(id,!!t)}
function toast(t,cls,ms){var d=document.createElement('div');d.className='toast'+(cls?' '+cls:'');d.textContent=t;$('toasts').appendChild(d);setTimeout(function(){d.remove()},ms||5000)}
function view(n){['setup','auth','recover','group','app'].forEach(function(v){show('v-'+v,v===n)});if(n==='app'&&map)setTimeout(function(){map.invalidateSize()},60)}
function busy(id,on,txt){var b=$(id);b.disabled=on;if(txt)b.textContent=txt}
function errText(e){var m=String(e&&e.message||e||'').toLowerCase();
  if(m.indexOf('invalid login')>-1)return 'E-Mail oder Passwort stimmt nicht.';
  if(m.indexOf('already registered')>-1)return 'Diese E-Mail ist schon registriert. Bitte melde dich an.';
  if(m.indexOf('not confirmed')>-1)return 'Bitte bestätige zuerst deine E-Mail-Adresse über den Link in der Mail.';
  if(m.indexOf('invalid_code')>-1)return 'Dieser Einladungscode ist ungültig.';
  if(m.indexOf('already_member')>-1)return 'Du bist schon in einer Gruppe.';
  if(m.indexOf('invalid_input')>-1)return 'Bitte alle Felder ausfüllen.';
  if(m.indexOf('too_many')>-1)return 'Du hast schon 10 Schlüssel. Widerrufe zuerst einen alten.';
  if(m.indexOf('no_group')>-1)return 'Du bist in keiner Gruppe.';
  if(m.indexOf('rate limit')>-1)return 'Zu viele Versuche. Bitte warte einen Moment.';
  if(m.indexOf('failed to fetch')>-1||m.indexOf('load failed')>-1)return 'Keine Verbindung. Prüfe dein Internet.';
  return 'Fehler: '+(e&&e.message||e)}
function confirmTap(btn,label,fn){var t=btn.textContent;btn.onclick=function(){
  if(btn.dataset.arm){fn();return}btn.dataset.arm='1';btn.textContent=label;
  setTimeout(function(){delete btn.dataset.arm;btn.textContent=t},4000)}}
function notify(title,body,cls){toast(title+': '+body,cls,cls?9000:5000);
  if(window.Notification&&Notification.permission==='granted'){
    if(navigator.serviceWorker&&navigator.serviceWorker.ready)navigator.serviceWorker.ready.then(function(r){r.showNotification(title,{body:body,icon:'icon.svg'})});
    else{try{new Notification(title,{body:body})}catch(e){}}}}
function swatches(id){var box=$(id);box.textContent='';COLORS.forEach(function(c){var b=document.createElement('button');b.type='button';b.style.background=c;b.setAttribute('aria-label','Farbe '+c);
  b.className=picks[id]===c?'on':'';b.onclick=function(){picks[id]=c;swatches(id)};box.appendChild(b)})}

/* Start und Anmeldung */
function init(){
  if(!cfg||String(cfg.SUPABASE_URL).indexOf('DEINE')===0){view('setup');return}
  sb=supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY);
  if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(function(){});
  ['jSw','gSw','pfSw'].forEach(swatches);
  sb.auth.onAuthStateChange(function(ev,session){setTimeout(function(){
    if(ev==='PASSWORD_RECOVERY'){user=session.user;view('recover');return}
    if(ev==='SIGNED_OUT'){handleSession(null);return}
    if(ev==='INITIAL_SESSION'||ev==='SIGNED_IN')handleSession(session);
  },0)});
  sb.auth.getSession().then(function(r){if(!r.data.session&&!user)view('auth')});
}
function handleSession(session){
  if(!session){user=null;teardown();view('auth');return}
  if(user&&user.id===session.user.id)return;
  user=session.user;
  var nm=(user.email||'').split('@')[0];
  $('jDisp').value=nm;$('gDisp').value=nm;$('whoAmI').textContent=user.email||'';$('acct').textContent='Angemeldet als '+(user.email||'');
  loadMembership();
}
function loadMembership(){
  sb.from('members').select('*').eq('user_id',user.id).maybeSingle().then(function(r){
    if(r.data){mem=r.data;enterApp()}else{mem=null;view('group')}
  });
}
function doAuth(){
  var email=$('email').value.trim(),pw=$('password').value;
  if(!email||pw.length<8){msg('authMsg','Bitte E-Mail und ein Passwort mit mindestens 8 Zeichen eingeben.');return}
  msg('authMsg','');busy('authBtn',true);
  var p=authMode==='signup'?sb.auth.signUp({email:email,password:pw}):sb.auth.signInWithPassword({email:email,password:pw});
  p.then(function(r){busy('authBtn',false);
    if(r.error){msg('authMsg',errText(r.error));return}
    if(authMode==='signup'&&!r.data.session)msg('authMsg','Fast geschafft: Wir haben dir eine E-Mail geschickt. Öffne den Link darin und melde dich danach an.',true);
  }).catch(function(e){busy('authBtn',false);msg('authMsg',errText(e))});
}
function setMode(m){authMode=m;$('tabLogin').classList.toggle('on',m==='login');$('tabSignup').classList.toggle('on',m==='signup');
  $('authBtn').textContent=m==='login'?'Anmelden':'Konto erstellen';$('password').autocomplete=m==='login'?'current-password':'new-password';msg('authMsg','')}
function logout(){stopShare(function(){sb.auth.signOut()})}

/* Gruppe erstellen / beitreten / verlassen */
function afterGroup(r,id){
  if(r.error){msg(id,errText(r.error));return}
  loadMembership();
}
function createGroup(){
  msg('createMsg','');busy('createBtn',true);
  sb.rpc('create_group',{p_name:$('gName').value,p_display:$('gDisp').value,p_color:picks.gSw}).then(function(r){busy('createBtn',false);afterGroup(r,'createMsg')});
}
function joinGroup(){
  msg('joinMsg','');busy('joinBtn',true);
  sb.rpc('join_group',{p_code:$('jCode').value,p_display:$('jDisp').value,p_color:picks.jSw}).then(function(r){busy('joinBtn',false);afterGroup(r,'joinMsg')});
}
function leaveGroup(){
  stopShare(function(){sb.rpc('leave_group').then(function(r){
    if(r.error){toast(errText(r.error));return}
    teardown();mem=null;view('group');
  })});
}
function kicked(){toast('Du wurdest aus der Gruppe entfernt.','sos',8000);stopShare();teardown();mem=null;view('group')}

/* App starten */
function initMap(){
  if(map)return;
  map=L.map('map',{zoomControl:false,attributionControl:true}).setView([51.1,10.4],6);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap'}).addTo(map);
  histLayer=L.layerGroup().addTo(map);placeLayer=L.layerGroup().addTo(map);
}
function enterApp(){
  started=true;view('app');initMap();
  $('pfName').value=mem.display_name;$('pfDev').value=mem.device||defaultDevice();picks.pfSw=mem.color;swatches('pfSw');
  sb.from('groups').select('*').eq('id',mem.group_id).maybeSingle().then(function(r){grp=r.data;renderGroup()});
  loadMembers();loadPositions();loadPlaces();loadEvents();loadKeys();subscribe();
  if(!tick)tick=setInterval(onTick,30000);
  setTab(null);
}
function defaultDevice(){var ua=navigator.userAgent;return /iPad/.test(ua)?'iPad':/iPhone/.test(ua)?'iPhone':/Android/.test(ua)?'Android-Handy':'Computer'}
function subscribe(){
  var f='group_id=eq.'+mem.group_id;
  chan=sb.channel('grp-'+mem.group_id)
    .on('postgres_changes',{event:'*',schema:'public',table:'members',filter:f},loadMembers)
    .on('postgres_changes',{event:'*',schema:'public',table:'positions',filter:f},function(p){if(p.new&&p.new.user_id){pos[p.new.user_id]=p.new;drawMarkers();renderMembers()}})
    .on('postgres_changes',{event:'*',schema:'public',table:'places',filter:f},loadPlaces)
    .on('postgres_changes',{event:'INSERT',schema:'public',table:'events',filter:f},function(p){onEvent(p.new,true)})
    .subscribe();
}
function onTick(){
  renderMembers();
  sb.from('members').select('user_id').eq('user_id',user.id).maybeSingle().then(function(r){if(!r.error&&!r.data&&started)kicked()});
}
function teardown(){
  started=false;
  if(chan){sb.removeChannel(chan);chan=null}
  if(tick){clearInterval(tick);tick=null}
  members={};pos={};places=[];events=[];inside={};lastHist=null;lastPos=null;fitted=false;grp=null;
  if(map){Object.keys(markers).forEach(function(k){map.removeLayer(markers[k])});histLayer.clearLayers();placeLayer.clearLayers()}
  markers={};
  ['memList','events','places'].forEach(function(i){$(i).textContent=''});
}

/* Daten laden */
function loadMembers(){sb.from('members').select('*').eq('group_id',mem.group_id).then(function(r){
  if(r.error)return;members={};(r.data||[]).forEach(function(m){members[m.user_id]=m});
  if(members[user.id]){mem=members[user.id]}
  renderMembers();drawMarkers();fillPersons();renderGroup()})}
function loadPositions(){sb.from('positions').select('*').eq('group_id',mem.group_id).then(function(r){
  pos={};(r.data||[]).forEach(function(p){pos[p.user_id]=p});drawMarkers();renderMembers()})}
function loadEvents(){sb.from('events').select('*').eq('group_id',mem.group_id).order('created_at',{ascending:false}).limit(30).then(function(r){
  events=[];(r.data||[]).reverse().forEach(function(e){onEvent(e,false)})})}
function loadPlaces(){sb.from('places').select('*').eq('group_id',mem.group_id).order('name').then(function(r){
  places=r.data||[];placeLayer.clearLayers();var ul=$('places');ul.textContent='';
  if(!places.length){var e=document.createElement('li');e.className='muted';e.textContent='Noch keine Orte gespeichert.';ul.appendChild(e)}
  places.forEach(function(p){
    L.circle([p.lat,p.lon],{radius:p.radius,color:'#1d5fd0',weight:2,fillOpacity:.08}).bindTooltip(p.name).addTo(placeLayer);
    var li=document.createElement('li');li.className='item';
    var g=document.createElement('div');g.className='grow';g.innerHTML='<b>'+esc(p.name)+'</b><span class="muted">Radius '+p.radius+' m</span>';
    g.style.cursor='pointer';g.onclick=function(){map.setView([p.lat,p.lon],16)};
    var b=document.createElement('button');b.className='sm ghost';b.textContent='Löschen';confirmTap(b,'Sicher?',function(){sb.from('places').delete().eq('id',p.id).then(loadPlaces)});
    li.appendChild(g);li.appendChild(b);ul.appendChild(li);
  })})}

/* Anzeige */
function pinIcon(m,p){return L.divIcon({className:'',html:'<div class="pin'+(p.sharing?'':' off')+'" style="background:'+col(m.color)+'">'+esc((m.display_name||'?').charAt(0).toUpperCase())+'</div>',iconSize:[36,36],iconAnchor:[18,18]})}
function drawMarkers(){
  if(!map)return;var pts=[];
  Object.keys(markers).forEach(function(k){if(!members[k]||!pos[k]||pos[k].lat==null){map.removeLayer(markers[k]);delete markers[k]}});
  Object.keys(pos).forEach(function(id){
    var p=pos[id],m=members[id];if(!m||p.lat==null)return;pts.push([p.lat,p.lon]);
    var pop='<b>'+esc(m.display_name)+'</b> · '+esc(m.device||'')+'<br>'+ago(p.updated_at)+(p.bat!=null?' · Akku '+Math.round(p.bat*100)+' %':'');
    if(markers[id])markers[id].setLatLng([p.lat,p.lon]).setIcon(pinIcon(m,p)).setPopupContent(pop);
    else markers[id]=L.marker([p.lat,p.lon],{icon:pinIcon(m,p)}).bindPopup(pop).addTo(map);
  });
  if(!fitted&&pts.length){fitted=true;map.fitBounds(pts,{padding:[60,60],maxZoom:16})}
}
function renderMembers(){
  var ul=$('memList');ul.textContent='';if(!mem)return;var owner=mem.role==='owner';
  Object.keys(members).map(function(k){return members[k]}).sort(function(a,b){return a.display_name.localeCompare(b.display_name)}).forEach(function(m){
    var p=pos[m.user_id],li=document.createElement('li');li.className='item';
    var av=document.createElement('div');av.className='av';av.style.background=col(m.color);av.textContent=m.display_name.charAt(0).toUpperCase();
    var g=document.createElement('div');g.className='grow';
    var parts=[];
    if(!p||p.lat==null)parts.push('noch kein Standort');
    else{parts.push((p.sharing?'live · ':'zuletzt ')+ago(p.updated_at));
      if(m.user_id!==user.id&&lastPos)parts.push(fmtD(dist(lastPos,p))+' entfernt');
      if(p.bat!=null)parts.push('Akku '+Math.round(p.bat*100)+' %')}
    g.innerHTML='<b>'+esc(m.display_name)+(m.user_id===user.id?'<span class="badge">Du</span>':'')+(m.role==='owner'?'<span class="badge">Inhaber</span>':'')+'</b><span class="muted'+(p&&p.lat!=null&&Date.now()-new Date(p.updated_at).getTime()>600000?' stale':'')+'">'+esc(m.device||'')+' · '+esc(parts.join(' · '))+'</span>';
    if(p&&p.lat!=null){g.style.cursor='pointer';g.onclick=function(){setTab(null);map.setView([p.lat,p.lon],16);if(markers[m.user_id])markers[m.user_id].openPopup()}}
    li.appendChild(av);li.appendChild(g);
    if(owner&&m.user_id!==user.id){var b=document.createElement('button');b.className='sm ghost';b.textContent='Entfernen';
      confirmTap(b,'Sicher?',function(){sb.rpc('remove_member',{p_user:m.user_id}).then(function(r){if(r.error)toast(errText(r.error));else loadMembers()})});li.appendChild(b)}
    ul.appendChild(li);
  });
}
function renderGroup(){
  if(!mem)return;
  $('topName').textContent=grp?grp.name:'Wo ist?';$('grpName').textContent=grp?grp.name:'';
  $('inviteCode').textContent=grp?grp.invite_code:'…';
  $('inviteNew').classList.toggle('hidden',mem.role!=='owner');
}
function fillPersons(){var s=$('hPerson'),cur=s.value;s.textContent='';
  Object.keys(members).forEach(function(k){var o=document.createElement('option');o.value=k;o.textContent=members[k].display_name+(k===user.id?' (du)':'');s.appendChild(o)});
  s.value=cur||user.id}

/* Teilen */
function setShareUi(on){var b=$('shareBtn');b.classList.toggle('on',on);$('shareTxt').textContent=on?'Du teilst live':'Standort teilen'}
function push(c){
  var now=Date.now();lastPos={lat:c.latitude,lon:c.longitude};checkPlaces();
  if(now-lastPush>=15000){lastPush=now;
    var row={user_id:user.id,group_id:mem.group_id,lat:c.latitude,lon:c.longitude,acc:c.accuracy,sharing:true,updated_at:new Date().toISOString()};
    var go=function(){sb.from('positions').upsert(row).then(function(r){if(r.error)toast('Senden fehlgeschlagen')})};
    if(navigator.getBattery)navigator.getBattery().then(function(b){row.bat=b.level;go()},go);else go();
  }
  if(!lastHist||(now-lastHist.t>=60000&&dist(lastHist,lastPos)>=25)||now-lastHist.t>=300000){
    lastHist={lat:lastPos.lat,lon:lastPos.lon,t:now};
    sb.from('history').insert({user_id:user.id,group_id:mem.group_id,lat:c.latitude,lon:c.longitude,acc:c.accuracy}).then(function(){});
  }
}
function startShare(){
  if(!navigator.geolocation){toast('Dieses Gerät kann keinen Standort ermitteln.');return}
  sharing=true;lastPush=0;setShareUi(true);
  watchId=navigator.geolocation.watchPosition(function(p){push(p.coords)},function(e){
    stopShare();toast(e.code===1?'Standortzugriff ist blockiert. Erlaube ihn in den Einstellungen.':'Standort konnte nicht ermittelt werden.','sos')},
    {enableHighAccuracy:true,maximumAge:10000,timeout:30000});
  try{if(navigator.wakeLock)navigator.wakeLock.request('screen').then(function(w){wake=w}).catch(function(){})}catch(e){}
}
function stopShare(done){
  var was=sharing;sharing=false;setShareUi(false);
  if(watchId!==null){navigator.geolocation.clearWatch(watchId);watchId=null}
  if(wake){try{wake.release()}catch(e){}wake=null}
  if(was&&user&&mem)sb.from('positions').update({sharing:false,updated_at:new Date().toISOString()}).eq('user_id',user.id).then(function(){if(done)done()});
  else if(done)done();
}

/* Orte, Meldungen, SOS */
function checkPlaces(){
  if(!lastPos)return;
  places.forEach(function(p){var d=dist(lastPos,p),was=inside[p.id],now=was?d<=p.radius+30:d<=p.radius;inside[p.id]=now;
    if(was!==undefined&&was!==now)sb.from('events').insert({group_id:mem.group_id,user_id:user.id,user_name:mem.display_name,place_name:p.name,kind:now?'arrive':'leave'}).then(function(){});
  });
}
function evText(e){return e.kind==='sos'?e.user_name+' braucht Hilfe!':e.user_name+(e.kind==='arrive'?' ist bei „':' hat „')+e.place_name+(e.kind==='arrive'?'“ angekommen':'“ verlassen')}
function onEvent(e,live){
  events.unshift(e);events=events.slice(0,30);
  var ul=$('events');ul.textContent='';show('evEmpty',!events.length);
  events.forEach(function(x){var li=document.createElement('li');li.className='item'+(x.kind==='sos'?' sosrow':'');
    var g=document.createElement('div');g.className='grow';g.innerHTML='<b>'+esc(evText(x))+'</b><span class="muted">'+ago(x.created_at)+'</span>';
    if(x.lat!=null){g.style.cursor='pointer';g.onclick=function(){setTab(null);map.setView([x.lat,x.lon],16)}}
    li.appendChild(g);ul.appendChild(li)});
  if(live&&e.user_id!==user.id){
    if(e.kind==='sos'){notify('SOS',evText(e),'sos');if(e.lat!=null){setTab(null);map.setView([e.lat,e.lon],16)}}
    else notify('Wo ist?',evText(e));
  }
}
function sendSos(){
  show('sosBox',false);
  var send=function(la,lo){sb.from('events').insert({group_id:mem.group_id,user_id:user.id,user_name:mem.display_name,kind:'sos',lat:la,lon:lo}).then(function(r){toast(r.error?'SOS konnte nicht gesendet werden.':'SOS wurde an die Gruppe gesendet.',r.error?'sos':'')})};
  if(!navigator.geolocation){send(lastPos?lastPos.lat:null,lastPos?lastPos.lon:null);return}
  navigator.geolocation.getCurrentPosition(function(p){send(p.coords.latitude,p.coords.longitude)},function(){send(lastPos?lastPos.lat:null,lastPos?lastPos.lon:null)},{enableHighAccuracy:true,timeout:8000,maximumAge:30000});
}

/* Verlauf */
function showRoute(){
  var id=$('hPerson').value,day=$('hDate').value;if(!id||!day)return;
  var d=new Date(day+'T00:00:00'),e=new Date(d.getTime()+864e5);
  sb.from('history').select('lat,lon,created_at').eq('user_id',id).gte('created_at',d.toISOString()).lt('created_at',e.toISOString()).order('created_at').limit(5000).then(function(r){
    histLayer.clearLayers();var rows=r.data||[],info=$('hInfo');
    if(!rows.length){info.textContent='Für diesen Tag gibt es keinen Verlauf.';return}
    var pts=rows.map(function(x){return [x.lat,x.lon]}),km=0,i;for(i=1;i<rows.length;i++)km+=dist(rows[i-1],rows[i]);
    var c=members[id]?col(members[id].color):'#1d5fd0';
    L.polyline(pts,{color:c,weight:5,opacity:.85}).addTo(histLayer);
    var t=function(x){return new Date(x.created_at).toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'})};
    L.circleMarker(pts[0],{radius:8,color:'#fff',weight:3,fillColor:'#1f8a4c',fillOpacity:1}).bindTooltip('Start '+t(rows[0])).addTo(histLayer);
    L.circleMarker(pts[pts.length-1],{radius:8,color:'#fff',weight:3,fillColor:'#c0392b',fillOpacity:1}).bindTooltip('Ende '+t(rows[rows.length-1])).addTo(histLayer);
    setTab(null);map.fitBounds(pts,{padding:[60,60],maxZoom:17});
    info.textContent=rows.length+' Punkte, '+t(rows[0])+' bis '+t(rows[rows.length-1])+' Uhr, etwa '+fmtD(km);
  });
}

/* Schlüssel für Kurzbefehle */
function loadKeys(){
  sb.from('device_keys').select('id,label,created_at,last_used').order('created_at').then(function(r){
    var ul=$('keyList');ul.textContent='';
    if(!r.data||!r.data.length){var e=document.createElement('li');e.className='muted';e.textContent='Noch kein Schlüssel.';ul.appendChild(e);return}
    r.data.forEach(function(k){
      var li=document.createElement('li');li.className='item';var g=document.createElement('div');g.className='grow';
      g.innerHTML='<b>'+esc(k.label)+'</b><span class="muted">'+(k.last_used?'zuletzt genutzt '+ago(k.last_used):'noch nie genutzt')+'</span>';
      var b=document.createElement('button');b.className='sm ghost';b.textContent='Widerrufen';
      confirmTap(b,'Sicher?',function(){sb.from('device_keys').delete().eq('id',k.id).then(loadKeys)});
      li.appendChild(g);li.appendChild(b);ul.appendChild(li)});
  });
}
function createKey(){
  busy('keyCreate',true);
  sb.rpc('create_device_key',{p_label:$('keyLabel').value.trim()||defaultDevice()}).then(function(r){
    busy('keyCreate',false);
    if(r.error){toast(errText(r.error));return}
    $('keyVal').textContent=r.data;$('urlVal').textContent=cfg.SUPABASE_URL+'/rest/v1/rpc/report_position';$('apiVal').textContent=cfg.SUPABASE_ANON_KEY;
    show('keyBox',true);loadKeys();
  });
}

/* Tabs */
function setTab(t){
  if(t===tab)t=null;if(t==='karte')t=null;
  tab=t;
  $('keyCreate').onclick=createKey;
  Array.prototype.forEach.call(document.querySelectorAll('[data-copy]'),function(b){b.onclick=function(){
    var t=$(b.dataset.copy).textContent;
    if(navigator.clipboard)navigator.clipboard.writeText(t).then(function(){toast('Kopiert.')},function(){toast('Kopieren nicht möglich. Markiere den Text von Hand.')});
    else toast('Kopieren nicht möglich. Markiere den Text von Hand.')}});
  Array.prototype.forEach.call(document.querySelectorAll('#tabs button'),function(b){b.classList.toggle('on',b.dataset.tab===(t||'karte'))});
  ['gruppe','verlauf','orte','mehr'].forEach(function(n){show('s-'+n,n===t)});
  $('sheet').classList.toggle('open',!!t);
  if(t!=='verlauf'&&histLayer)histLayer.clearLayers();
}

/* Bedienung */
document.addEventListener('DOMContentLoaded',function(){
  $('tabLogin').onclick=function(){setMode('login')};$('tabSignup').onclick=function(){setMode('signup')};
  $('authBtn').onclick=doAuth;$('password').onkeydown=function(e){if(e.key==='Enter')doAuth()};
  $('forgot').onclick=function(){var em=$('email').value.trim();if(!em){msg('authMsg','Gib oben deine E-Mail ein, dann schicken wir dir einen Link.');return}
    sb.auth.resetPasswordForEmail(em,{redirectTo:location.origin+location.pathname}).then(function(r){msg('authMsg',r.error?errText(r.error):'Wir haben dir einen Link zum Zurücksetzen geschickt.',!r.error)})};
  $('newPwBtn').onclick=function(){var pw=$('newPw').value;if(pw.length<8){msg('recMsg','Mindestens 8 Zeichen.');return}
    sb.auth.updateUser({password:pw}).then(function(r){if(r.error){msg('recMsg',errText(r.error));return}
      user=null;sb.auth.getSession().then(function(s){handleSession(s.data.session)})})};
  $('createBtn').onclick=createGroup;$('joinBtn').onclick=joinGroup;
  $('logout1').onclick=logout;$('logout2').onclick=logout;
  confirmTap($('leaveBtn'),'Wirklich verlassen?',leaveGroup);
  $('shareBtn').onclick=function(){sharing?stopShare():startShare()};
  $('locateBtn').onclick=function(){
    var go=function(la,lo){map.setView([la,lo],16)};
    if(lastPos)go(lastPos.lat,lastPos.lon);
    else if(navigator.geolocation)navigator.geolocation.getCurrentPosition(function(p){go(p.coords.latitude,p.coords.longitude)},function(){toast('Standort nicht verfügbar.')});
  };
  $('sosBtn').onclick=function(){show('sosBox',true)};$('sosNo').onclick=function(){show('sosBox',false)};$('sosYes').onclick=sendSos;
  $('hGo').onclick=showRoute;$('hDate').value=new Date().toISOString().slice(0,10);
  $('pAdd').onclick=function(){
    var n=$('pName').value.trim(),rad=parseInt($('pRad').value,10)||150,c=map.getCenter();
    if(!n){toast('Bitte einen Namen eingeben.');return}
    sb.from('places').insert({group_id:mem.group_id,name:n,lat:c.lat,lon:c.lng,radius:Math.min(2000,Math.max(50,rad))}).then(function(r){
      if(r.error)toast('Speichern fehlgeschlagen');else{$('pName').value='';loadPlaces()}});
  };
  $('pfSave').onclick=function(){
    var n=$('pfName').value.trim();if(!n){msg('pfMsg','Bitte einen Namen eingeben.');return}
    sb.from('members').update({display_name:n.slice(0,24),device:$('pfDev').value.trim().slice(0,24),color:picks.pfSw}).eq('user_id',user.id).then(function(r){
      msg('pfMsg',r.error?errText(r.error):'Gespeichert.',!r.error);if(!r.error)loadMembers()});
  };
  $('inviteShare').onclick=function(){
    if(!grp)return;var text='Tritt meiner Gruppe „'+grp.name+'“ bei Wo ist? bei. Einladungscode: '+grp.invite_code;
    if(navigator.share)navigator.share({title:'Wo ist?',text:text,url:location.origin+location.pathname}).catch(function(){});
    else if(navigator.clipboard)navigator.clipboard.writeText(text+' '+location.origin+location.pathname).then(function(){toast('Einladung kopiert.')});
  };
  $('inviteNew').onclick=function(){sb.rpc('regenerate_invite').then(function(r){if(r.error){toast(errText(r.error));return}grp.invite_code=r.data;renderGroup();toast('Neuer Code erstellt. Der alte ist ungültig.')})};
  $('notifyBtn').onclick=function(){
    if(!window.Notification){toast('Meldungen gehen hier nur, wenn die App auf dem Home-Bildschirm liegt.');return}
    Notification.requestPermission().then(function(p){toast(p==='granted'?'Meldungen sind erlaubt.':'Meldungen sind blockiert.')})};
  Array.prototype.forEach.call(document.querySelectorAll('#tabs button'),function(b){b.onclick=function(){setTab(b.dataset.tab)}});
  init();
});
})();
