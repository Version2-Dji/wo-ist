(function(){
'use strict';
var cfg=window.WO_CONFIG, $=function(id){return document.getElementById(id)};
var sb,me,map,chan,histLayer,placeLayer,watchId=null,sharing=false,wake=null,fitted=false;
var members={},markers={},places=[],events=[],inside={},lastPush=0,lastHist=null,lastPos=null;

function store(k,v){try{if(v===undefined)return localStorage.getItem(k);localStorage.setItem(k,v)}catch(e){return null}}
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function show(id,on){$(id).classList.toggle('hidden',!on)}
function dist(a,b){var R=6371000,r=Math.PI/180,x=(b.lat-a.lat)*r,y=(b.lon-a.lon)*r,
  h=Math.sin(x/2)*Math.sin(x/2)+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin(y/2)*Math.sin(y/2);return 2*R*Math.asin(Math.sqrt(h))}
function fmtD(m){return m<1000?Math.round(m)+' m':(m/1000).toFixed(1)+' km'}
function ago(t){var s=Math.max(0,(Date.now()-new Date(t).getTime())/1000);
  if(s<60)return 'gerade eben';if(s<3600)return 'vor '+Math.round(s/60)+' Min.';
  if(s<86400)return 'vor '+Math.round(s/3600)+' Std.';return 'vor '+Math.round(s/86400)+' Tg.'}
function toast(t){var d=document.createElement('div');d.className='toast';d.textContent=t;$('toasts').appendChild(d);setTimeout(function(){d.remove()},6000)}
function notify(title,body){
  toast(title+' – '+body);
  if(window.Notification&&Notification.permission==='granted'){
    if(navigator.serviceWorker&&navigator.serviceWorker.ready){navigator.serviceWorker.ready.then(function(r){r.showNotification(title,{body:body,icon:'icon.svg'})})}
    else{try{new Notification(title,{body:body})}catch(e){}}
  }
}

function init(){
  if(!cfg||String(cfg.SUPABASE_URL).indexOf('DEINE')===0){show('setup',true);return}
  sb=supabase.createClient(cfg.SUPABASE_URL,cfg.SUPABASE_ANON_KEY);
  if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(function(){});
  $('name').value=store('wo-name')||'';
  var ua=navigator.userAgent;
  $('device').value=store('wo-device')||(/iPad/.test(ua)?'iPad':/iPhone/.test(ua)?'iPhone':/Android/.test(ua)?'Android-Handy':'Computer');
  $('code').value=store('wo-code')||'';
  sb.auth.getSession().then(function(r){
    if(!r.data.session){show('login',true);return}
    sb.from('profiles').select('group_code').eq('id',r.data.session.user.id).maybeSingle().then(function(p){
      if(p.data&&store('wo-name')){enter(r.data.session.user.id,store('wo-name'),store('wo-device'),p.data.group_code)}
      else show('login',true);
    });
  });
}

function login(){
  var name=$('name').value.trim(),dev=$('device').value.trim()||'Gerät',code=$('code').value.trim().toLowerCase().replace(/[^a-z0-9-]/g,'-');
  var err=$('loginErr');
  if(!name||code.length<6){err.textContent='Bitte Namen und einen Gruppencode mit mindestens 6 Zeichen eingeben.';show('loginErr',true);return}
  show('loginErr',false);
  sb.auth.getSession().then(function(r){
    if(r.data.session)return r.data.session.user;
    return sb.auth.signInAnonymously().then(function(a){if(a.error)throw a.error;return a.data.user});
  }).then(function(u){
    return sb.from('profiles').upsert({id:u.id,group_code:code}).then(function(p){
      if(p.error)throw p.error;
      return sb.from('positions').upsert({id:u.id,group_code:code,name:name,device:dev,sharing:false,updated_at:new Date().toISOString()});
    }).then(function(p){
      if(p.error)throw p.error;
      store('wo-name',name);store('wo-device',dev);store('wo-code',code);
      enter(u.id,name,dev,code);
    });
  }).catch(function(e){err.textContent='Anmeldung fehlgeschlagen: '+(e.message||e);show('loginErr',true)});
}

function initMap(){
  map=L.map('map',{zoomControl:true}).setView([51.1,10.4],6);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap-Mitwirkende'}).addTo(map);
  histLayer=L.layerGroup().addTo(map);placeLayer=L.layerGroup().addTo(map);
}

function enter(id,name,dev,code){
  me={id:id,name:name,device:dev,code:code};
  show('login',false);show('app',true);
  if(!map)initMap();
  setTimeout(function(){map.invalidateSize()},50);
  loadAll();
  var f='group_code=eq.'+code;
  chan=sb.channel('grp-'+code)
    .on('postgres_changes',{event:'*',schema:'public',table:'positions',filter:f},function(p){if(p.new&&p.new.id){members[p.new.id]=p.new;drawMembers()}})
    .on('postgres_changes',{event:'*',schema:'public',table:'places',filter:f},loadPlaces)
    .on('postgres_changes',{event:'INSERT',schema:'public',table:'events',filter:f},function(p){onEvent(p.new,true)})
    .subscribe();
  setInterval(renderList,30000);
}

function loadAll(){
  sb.from('positions').select('*').eq('group_code',me.code).then(function(r){
    (r.data||[]).forEach(function(m){members[m.id]=m});drawMembers();
  });
  loadPlaces();
  sb.from('events').select('*').eq('group_code',me.code).order('created_at',{ascending:false}).limit(30).then(function(r){
    events=[];(r.data||[]).reverse().forEach(function(e){onEvent(e,false)});
  });
}

function icon(m){return L.divIcon({className:'',html:'<div class="pin'+(m.sharing?'':' off')+'">'+esc((m.name||'?').charAt(0).toUpperCase())+'</div>',iconSize:[34,34],iconAnchor:[17,17]})}
function drawMembers(){
  var pts=[];
  Object.keys(members).forEach(function(id){
    var m=members[id];if(m.lat==null)return;pts.push([m.lat,m.lon]);
    var pop='<b>'+esc(m.name)+'</b> · '+esc(m.device)+'<br>'+ago(m.updated_at)+(m.bat!=null?' · Akku '+Math.round(m.bat*100)+' %':'');
    if(markers[id])markers[id].setLatLng([m.lat,m.lon]).setIcon(icon(m)).setPopupContent(pop);
    else markers[id]=L.marker([m.lat,m.lon],{icon:icon(m)}).bindPopup(pop).addTo(map);
  });
  if(!fitted&&pts.length){fitted=true;map.fitBounds(pts,{padding:[40,40],maxZoom:16})}
  renderList();fillPersons();
}
function renderList(){
  var ul=$('members');ul.textContent='';
  Object.keys(members).map(function(k){return members[k]}).sort(function(a,b){return String(a.name).localeCompare(b.name)}).forEach(function(m){
    var li=document.createElement('li'),t=document.createElement('div'),s=document.createElement('div');
    t.textContent=m.name+' · '+m.device+(m.id===me.id?' (du)':'');t.style.fontWeight='600';
    var parts=[];
    if(m.lat==null)parts.push('noch kein Standort');
    else{parts.push((m.sharing?'live, ':'zuletzt ')+ago(m.updated_at));
      if(m.id!==me.id&&lastPos)parts.push(fmtD(dist(lastPos,m))+' entfernt');
      if(m.bat!=null)parts.push('Akku '+Math.round(m.bat*100)+' %')}
    s.className='muted';s.textContent=parts.join(' · ');
    if(m.lat!=null&&Date.now()-new Date(m.updated_at).getTime()>600000)s.classList.add('stale');
    li.appendChild(t);li.appendChild(s);
    if(m.lat!=null){li.style.cursor='pointer';li.onclick=function(){map.setView([m.lat,m.lon],16);if(markers[m.id])markers[m.id].openPopup()}}
    ul.appendChild(li);
  });
}

/* Standort teilen */
function push(c){
  var now=Date.now();lastPos={lat:c.latitude,lon:c.longitude};
  checkPlaces();
  if(now-lastPush>=15000){
    lastPush=now;
    var row={id:me.id,group_code:me.code,name:me.name,device:me.device,lat:c.latitude,lon:c.longitude,acc:c.accuracy,sharing:true,updated_at:new Date().toISOString()};
    var go=function(){sb.from('positions').upsert(row).then(function(r){if(r.error)toast('Senden fehlgeschlagen')})};
    if(navigator.getBattery)navigator.getBattery().then(function(b){row.bat=b.level;go()},go);else go();
  }
  if(!lastHist||(now-lastHist.t>=60000&&dist(lastHist,lastPos)>=25)||now-lastHist.t>=300000){
    lastHist={lat:lastPos.lat,lon:lastPos.lon,t:now};
    sb.from('history').insert({user_id:me.id,group_code:me.code,lat:c.latitude,lon:c.longitude,acc:c.accuracy}).then(function(){});
  }
}
function startShare(){
  if(!navigator.geolocation){$('shareInfo').textContent='Dieses Gerät kann keinen Standort ermitteln.';return}
  sharing=true;lastPush=0;$('shareBtn').textContent='Teilen beenden';
  $('shareInfo').textContent='Du teilst deinen Standort. Lass die App geöffnet.';
  watchId=navigator.geolocation.watchPosition(function(p){push(p.coords)},function(e){
    stopShare();$('shareInfo').textContent=e.code===1?'Standortzugriff ist blockiert. Erlaube ihn in den Einstellungen.':'Standort konnte nicht ermittelt werden.';
  },{enableHighAccuracy:true,maximumAge:10000,timeout:30000});
  try{if(navigator.wakeLock)navigator.wakeLock.request('screen').then(function(w){wake=w}).catch(function(){})}catch(e){}
}
function stopShare(){
  sharing=false;$('shareBtn').textContent='Standort teilen';
  if(watchId!==null){navigator.geolocation.clearWatch(watchId);watchId=null}
  if(wake){try{wake.release()}catch(e){}wake=null}
  if(me)sb.from('positions').update({sharing:false,updated_at:new Date().toISOString()}).eq('id',me.id).then(function(){});
}

/* Orte und Meldungen */
function loadPlaces(){
  sb.from('places').select('*').eq('group_code',me.code).order('name').then(function(r){
    places=r.data||[];placeLayer.clearLayers();
    var ul=$('places');ul.textContent='';
    places.forEach(function(p){
      L.circle([p.lat,p.lon],{radius:p.radius,color:'#1d5fd0',weight:2,fillOpacity:.08}).bindTooltip(p.name).addTo(placeLayer);
      var li=document.createElement('li'),b=document.createElement('button');
      li.textContent=p.name+' ('+p.radius+' m) ';b.className='ghost';b.textContent='Löschen';
      b.onclick=function(){sb.from('places').delete().eq('id',p.id).then(loadPlaces)};
      li.appendChild(b);ul.appendChild(li);
    });
  });
}
function checkPlaces(){
  if(!lastPos)return;
  places.forEach(function(p){
    var d=dist(lastPos,p),was=inside[p.id],now=was?d<=p.radius+30:d<=p.radius;
    inside[p.id]=now;
    if(was!==undefined&&was!==now){
      sb.from('events').insert({group_code:me.code,user_id:me.id,user_name:me.name,place_name:p.name,kind:now?'arrive':'leave'}).then(function(){});
    }
  });
}
function onEvent(e,live){
  events.unshift(e);events=events.slice(0,30);
  var ul=$('events');ul.textContent='';show('evEmpty',!events.length);
  events.forEach(function(x){
    var li=document.createElement('li');
    li.textContent=x.user_name+' ist '+(x.kind==='arrive'?'bei „':'von „')+x.place_name+'“ '+(x.kind==='arrive'?'angekommen':'gegangen')+' · '+ago(x.created_at);
    ul.appendChild(li);
  });
  if(live&&e.user_id!==me.id)notify('Wo ist?',e.user_name+' ist '+(e.kind==='arrive'?'bei ':'weg von ')+e.place_name);
}

/* Verlauf */
function fillPersons(){
  var sel=$('hPerson'),cur=sel.value;sel.textContent='';
  Object.keys(members).forEach(function(id){var o=document.createElement('option');o.value=id;o.textContent=members[id].name+' · '+members[id].device;sel.appendChild(o)});
  if(cur)sel.value=cur;
}
function showRoute(){
  var id=$('hPerson').value,day=$('hDate').value;if(!id||!day)return;
  var d=new Date(day+'T00:00:00'),e=new Date(d.getTime()+864e5);
  sb.from('history').select('lat,lon,created_at').eq('user_id',id).gte('created_at',d.toISOString()).lt('created_at',e.toISOString()).order('created_at').limit(5000).then(function(r){
    histLayer.clearLayers();
    var rows=r.data||[],info=$('hInfo');
    if(!rows.length){info.textContent='Für diesen Tag gibt es keinen Verlauf.';return}
    var pts=rows.map(function(x){return [x.lat,x.lon]}),km=0;
    for(var i=1;i<rows.length;i++)km+=dist(rows[i-1],rows[i]);
    L.polyline(pts,{color:'#1d5fd0',weight:4}).addTo(histLayer);
    var t=function(x){return new Date(x.created_at).toLocaleTimeString('de-DE',{hour:'2-digit',minute:'2-digit'})};
    L.circleMarker(pts[0],{radius:8,color:'#1f8a4c',fillOpacity:1}).bindTooltip('Start '+t(rows[0])).addTo(histLayer);
    L.circleMarker(pts[pts.length-1],{radius:8,color:'#c0392b',fillOpacity:1}).bindTooltip('Ende '+t(rows[rows.length-1])).addTo(histLayer);
    map.fitBounds(pts,{padding:[40,40],maxZoom:17});
    info.textContent=rows.length+' Punkte, '+t(rows[0])+' bis '+t(rows[rows.length-1])+' Uhr, etwa '+fmtD(km);
  });
}

/* Bedienung */
document.addEventListener('DOMContentLoaded',function(){
  $('loginBtn').onclick=login;
  $('shareBtn').onclick=function(){sharing?stopShare():startShare()};
  $('leaveBtn').onclick=function(){
    if(sharing)stopShare();if(chan)sb.removeChannel(chan);
    members={};Object.keys(markers).forEach(function(k){map.removeLayer(markers[k])});markers={};fitted=false;
    show('app',false);show('login',true);
  };
  $('notifyBtn').onclick=function(){
    if(!window.Notification){toast('Dieser Browser kann keine Meldungen. Auf dem iPad: App zum Home-Bildschirm hinzufügen.');return}
    Notification.requestPermission().then(function(p){toast(p==='granted'?'Meldungen sind erlaubt.':'Meldungen sind blockiert.')});
  };
  $('hGo').onclick=showRoute;
  $('hDate').value=new Date().toISOString().slice(0,10);
  $('pAdd').onclick=function(){
    var n=$('pName').value.trim(),rad=parseInt($('pRad').value,10)||150,c=map.getCenter();
    if(!n){toast('Bitte einen Namen eingeben.');return}
    sb.from('places').insert({group_code:me.code,name:n,lat:c.lat,lon:c.lng,radius:Math.min(2000,Math.max(50,rad))}).then(function(r){
      if(r.error)toast('Speichern fehlgeschlagen');else{$('pName').value='';loadPlaces()}
    });
  };
  Array.prototype.forEach.call(document.querySelectorAll('nav button'),function(b){
    b.onclick=function(){
      Array.prototype.forEach.call(document.querySelectorAll('nav button'),function(x){x.classList.toggle('on',x===b)});
      ['karte','verlauf','orte','meld'].forEach(function(t){show('t-'+t,t===b.dataset.tab)});
      if(b.dataset.tab!=='verlauf')histLayer.clearLayers();
    };
  });
  init();
});
})();
