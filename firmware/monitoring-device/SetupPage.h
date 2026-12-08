#pragma once

#include <Arduino.h>

constexpr char SETUP_PAGE[] PROGMEM = R"HTML(<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MachineIOT Device Setup</title>
<style>
:root{font:16px system-ui,sans-serif;color:#17243a;background:#edf2f7}
*{box-sizing:border-box}body{margin:0}header{background:#172840;color:white;padding:1rem max(1rem,calc((100% - 720px)/2));font-weight:700}
main{max-width:760px;margin:auto;padding:1rem}section{background:white;border:1px solid #d6e0ed;border-radius:12px;padding:1rem;margin-bottom:1rem}
h1,h2{line-height:1.2;margin:.35rem 0 .75rem}h2{font-size:1.15rem}p,dl{margin:.5rem 0}
dl{display:grid;grid-template-columns:1fr 1fr;gap:.4rem}dd{margin:0;overflow-wrap:anywhere}
label{display:block;font-weight:600;margin:.65rem 0 .3rem}input,select,textarea,button{font:inherit}
input:not([type=checkbox]),select,textarea{width:100%;padding:.6rem;border:1px solid #8999af;border-radius:6px}
textarea{height:5rem}button{background:#245cac;color:white;border:0;border-radius:6px;padding:.65rem .85rem;margin:.35rem .25rem .15rem 0}
button.secondary{background:#e4edf9;color:#172840}button.danger{background:#a53338}button:disabled{opacity:.55}
small{color:#415674}#notice{position:sticky;top:0;background:#e5f2ff;border:1px solid #afcce8;padding:.75rem;border-radius:6px;min-height:2.5rem;z-index:1}
@media(min-width:640px){.grid{display:grid;grid-template-columns:1fr 1fr;gap:.75rem}}
</style></head><body><header>MachineIOT</header><main><h1>Device setup</h1>
<p id="notice" role="status" aria-live="polite">Loading device configuration…</p>
<section><h2>Device status</h2><dl id="device"></dl></section>
<form id="form" autocomplete="off"><section><h2>Wi-Fi network</h2>
<button class="secondary" type="button" id="scan">Scan networks</button>
<label for="networks">Discovered networks</label><select id="networks"><option value="">Enter an SSID manually</option></select>
<label for="ssid">Network name (SSID)</label><input id="ssid" name="ssid" maxlength="32" required>
<label for="password">Wi-Fi password</label><input type="password" id="password" name="password" maxlength="63" autocomplete="new-password">
<small>Leave blank to retain the password for the saved SSID.</small>
<label><input type="checkbox" name="openNetwork"> This is an open Wi-Fi network</label></section>
<section><h2>Backend and pairing</h2>
<label for="origin">Backend origin</label><input id="origin" name="origin" maxlength="270" placeholder="https://monitoring.example" required>
<label><input type="checkbox" name="localHttp"> Allow development HTTP on a trusted private network</label>
<label for="rootCa">HTTPS root CA (PEM)</label><textarea id="rootCa" name="rootCa" maxlength="4096" spellcheck="false"></textarea>
<small>Leave blank to retain the current trust anchor for the saved HTTPS origin.</small>
<div class="grid"><div><label for="deviceId">MachineIOT device UUID</label><input id="deviceId" name="deviceId" maxlength="36" required></div>
<div><label for="code">One-time pairing code</label><input type="password" id="code" name="code" maxlength="100" autocomplete="new-password"></div></div>
</section><section><h2>Telemetry</h2>
<label for="interval">Publishing interval (milliseconds)</label><input type="number" id="interval" name="interval" min="1000" max="60000" required>
<label><input type="checkbox" name="vibration"> MPU6050 vibration</label>
<label><input type="checkbox" name="temperature"> DS18B20 temperature</label>
<label><input type="checkbox" name="microphone"> INMP441 microphone</label></section>
<section><h2>Apply settings</h2>
<button type="button" data-action="wifi">Test Wi-Fi</button>
<button type="button" data-action="backend">Test backend</button>
<button type="button" data-action="pair">Pair device</button>
<button type="button" data-action="save">Save and restart</button>
</section></form><section><h2>Device controls</h2>
<button class="secondary" type="button" data-action="restart">Restart</button>
<button class="danger" type="button" data-action="clear">Clear local pairing credential</button>
<button class="danger" type="button" data-action="reset">Restore factory settings</button>
</section></main>
<script>
const token="%%TOKEN%%", form=document.querySelector('#form'), notice=document.querySelector('#notice'), device=document.querySelector('#device');
const names={hardware:'Hardware ID',firmware:'Firmware',configuration:'Configuration',wifi:'Wi-Fi',pairing:'Pairing',mpu:'MPU6050',probe:'DS18B20',mic:'INMP441'};
const controls=[...document.querySelectorAll('button')]; let busy=false;
function showStatus(data){device.replaceChildren();for(const [key,label] of Object.entries(names)){const a=document.createElement('dt'),b=document.createElement('dd');a.textContent=label;b.textContent=data[key]||'—';device.append(a,b);}}
async function getStatus(initial=false){if(busy&&!initial)return;try{const res=await fetch('/status');const data=await res.json();showStatus(data);
if(initial){for(const k of ['ssid','origin','deviceId','interval'])form.elements[k].value=data[k];for(const k of ['localHttp','vibration','temperature','microphone'])form.elements[k].checked=data[k];notice.textContent='Enter your settings, then test Wi-Fi and the backend.';}
}catch{if(initial)notice.textContent='Reconnect to the setup hotspot and reload this page.';}}
function payload(action){const input={};if(['scan','clear','reset','restart'].includes(action))return input;for(const key of ['ssid','password','origin','deviceId','rootCa','interval'])input[key]=form.elements[key].value;
for(const key of ['localHttp','openNetwork','vibration','temperature','microphone'])input[key]=form.elements[key].checked;
if(action==='pair')input.code=form.elements.code.value;return input;}
async function send(action,input){const response=await fetch('/'+action,{method:'POST',headers:{'Content-Type':'application/json','X-Setup-Token':token},body:JSON.stringify(input)});return response.json();}
async function run(action){if(busy)return;
if(['clear','reset','restart'].includes(action)&&!confirm('Continue with '+action+'?'))return;
if(['backend','pair','save'].includes(action)&&!form.reportValidity())return;
if(action==='wifi'&&!form.elements.ssid.reportValidity())return;
busy=true;controls.forEach(b=>b.disabled=true);notice.textContent='Working…';
try{let reply=await send(action,payload(action));notice.textContent=reply.message;
if(action==='pair')form.elements.code.value='';
if(action==='scan'&&reply.ok){for(let i=0;i<20;i++){await new Promise(r=>setTimeout(r,850));reply=await (await fetch('/networks')).json();if(!reply.pending)break;}
const list=document.querySelector('#networks');list.length=1;for(const ssid of (reply.networks||[]))list.add(new Option(ssid,ssid));notice.textContent=reply.message;}}
catch{notice.textContent='Request interrupted. Reconnect to the setup hotspot and try again.';}
finally{busy=false;controls.forEach(b=>b.disabled=false);getStatus();}}
document.querySelector('#scan').onclick=()=>run('scan');document.querySelector('#networks').onchange=e=>{if(e.target.value)form.elements.ssid.value=e.target.value;};
document.querySelectorAll('[data-action]').forEach(b=>b.onclick=()=>run(b.dataset.action));form.onsubmit=e=>e.preventDefault();
getStatus(true);setInterval(()=>getStatus(),2500);
</script></body></html>)HTML";
