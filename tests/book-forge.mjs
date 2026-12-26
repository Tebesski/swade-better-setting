// Offline integration check. No requests leave the browser and no Foundry data is written.
import {chromium} from "playwright";
import {fileURLToPath} from "node:url";
import {resolve} from "node:path";
import assert from "node:assert/strict";
const modules = fileURLToPath(new URL("../../", import.meta.url));
const versions = {setting: 1, powers: 2, templates: 3, effects: 4};
const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || chromium.executablePath()});
try {
  const page = await browser.newPage();
  const failures = [];
  page.on("pageerror", e => failures.push(e.message));
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.href === "https://table.example/game") return route.fulfill({contentType:"text/html",body:"<!doctype html><html></html>"});
    const match = url.pathname.match(/^\/bazaar\/modules\/swade-better-(\w+)\/(\d+)\.0\.0\/(scripts|lang)\/([\w.-]+\.(?:mjs|json))$/);
    if (url.host !== "assets.forge-vtt.com" || !match || versions[match[1]] !== Number(match[2])) {
      failures.push(url.href);
      return route.abort();
    }
    return route.fulfill({path:resolve(modules,"swade-better-"+match[1],match[3],match[4]),
      headers:{"Access-Control-Allow-Origin":"*"},contentType:match[3]==="lang"?"application/json":"application/javascript"});
  });
  await page.goto("https://table.example/game");
  const result = await page.evaluate(async versions => {
    const read = (id, file) => import(`https://assets.forge-vtt.com/bazaar/modules/swade-better-${id}/${versions[id]}.0.0/scripts/${file}.mjs`);
    const listeners = new Map(), documents = new Map(), errors = [], prompts = [];
    const getFlag = function(scope, key){ return this.flags?.[scope]?.[key]; };
    const scope = "swade-better-powers";
    const user = {isGM:true, id:"gm", targets:new Set()};
    const scene = {id:"scene", tokens:new Map()};
    const caster = {uuid:"Actor.caster", itemTypes:{power:[]}, isOwner:true,testUserPermission:()=>true, flags:{}, getFlag};
    const actor = {uuid:"Actor.target",effects:[],isOwner:true,async createEmbeddedDocuments(type, entries) {
      for (const data of entries) this.effects.push({...data,active:true,async update(patch) {
        for(const [k,v] of Object.entries(patch)) {
          const parts=k.split("."), last=parts.pop();
          parts.reduce((s,p)=>s[p],this)[last]=v;
        }
      }});
    }};
    const token = {uuid:"Scene.scene.Token.target",documentName:"Token",actor,texture:{src:""},name:"Recipient",parent:scene};
    documents.set(token.uuid,token);
    user.targets.add({actor,document:token});
    let raised = false;
    globalThis.Hooks = {once(){},on(name,fn){if(!listeners.has(name))listeners.set(name,[]);listeners.get(name).push(fn);},
      callAll(name,...args){for(const fn of listeners.get(name)??[]) fn(...args);}};
    globalThis.ui = {notifications:{error:m=>errors.push(m),warn:m=>errors.push(m)}};
    globalThis.CONFIG = {queries:{},time:{roundTime:6},ActiveEffect:{documentClass:{getEffectStart:()=>({time:0})}}};
    globalThis.foundry = {utils:{deepClone:data=>structuredClone(data),randomID:()=>"sheet",fromUuidSync:id=>documents.get(id),fromUuid:async id=>documents.get(id)},
      applications:{api:{HandlebarsApplicationMixin:()=>class {},DialogV2:{prompt:async ({content,ok})=>{
        const form = document.createElement("form");
        form.innerHTML=content;
        prompts.push(!!form.querySelector(".hint"));
        if (form.elements.raise) form.elements.raise.value=raised?"1":"0";
        const mode=form.elements.namedItem("option.fc-deflection");
        if(mode) mode.value="ranged";
        const greater=form.querySelector('input[value="greater-arcane-protection"]');
        if(greater) greater.checked=true;
        return ok.callback(null,{form});
      }}}}};
    globalThis.canvas={scene};
    globalThis.game={settings:{register(){},get:(_,k)=>k==="fantasyCompanion"},user,users:{},messages:new Map(),scenes:new Map([[scene.id,scene]]),
      time:{calendar:{componentsToTime:()=>60}}, modules:new Map([["swade-fantasy-companion",{active:true}]])};
    const api=await read("setting","fantasy-companion");
    const damageDice=await read("setting","damage-dice");
    game.modules.set("swade-better-setting",{active:true,api:{...api,damageDice}});
    const library=await read("setting","power-library");
    const powers=await read("powers","apply-effects");
    const ward=await read("effects","arcane-resistance");
    await Promise.all([read("powers","power-damage"),read("effects","opposed"),read("templates","variants"),read("templates","library")]);
    library.registerPowerLibraries();
    powers.installApplyEffects();
    const power=key=>{
      const item={type:"power",uuid:"Actor.caster.Item."+key,actor:caster,system:{swid:key,duration:"5",description:""},
        name:key,flags:{},effects:[],getFlag,_stats:{compendiumSource:"Compendium.swade-fantasy-companion.swade-fc-powers.Item."+key}};
      documents.set(item.uuid,item);
      return item;
    };
    const deflection=power("deflection");
    const cast={id:"cast",itemUuid:deflection.uuid,actorUuid:caster.uuid,modifierOptions:{}};
    const message={id:"message",author:user,isContentVisible:true,isAuthor:true,isOwner:true,flags:{[scope]:{powerCast:cast},swade:{targets:[{uuid:token.uuid}]}},
      getFlag,rolls:[{total:2}],speaker:{scene:scene.id}};
    game.messages.set(message.id,message);
    const root=document.createElement("div");
    root.innerHTML='<div class="message-content"></div>';
    Hooks.callAll("renderChatMessageHTML",message,root);
    const control=root.querySelector(".sbp-apply-target-effect");
    control.click();
    await new Promise(done=>setTimeout(done,20));
    const direction=()=>actor.effects[0]?.flags?.["swade-better-setting"]?.fantasyCompanion?.against;
    const normal=direction();
    raised=true;
    control.dispatchEvent(new MouseEvent("click",{shiftKey:true}));
    await new Promise(done=>setTimeout(done,20));
    const corrected=direction();
    const other={...token,uuid:"Scene.scene.Token.other"};
    documents.set(other.uuid,other);
    let rejected=false;
    try {await powers.applyCastEffects({messageId:message.id,tokenUuid:other.uuid,manual:true},{user});}
    catch {rejected=true;}
    await powers.applyWithoutRoll(power("arcane-protection"));
    const context={rollType:"trait",roll:["power"],item:["hostile-power"]};
    ward.snapshotArcaneProtection(context,[{document:token}]);
    const trait={applied:[],value:0},damage=[];
    ward.applyArcaneProtectionToTrait(context,token,actor,trait);
    ward.applyArcaneProtectionToTrait(context,token,actor,trait);
    ward.appendArcaneProtectionDamage(context,token,actor,damage);
    return {errors,prompts,normal,corrected,rejected,effects:actor.effects.length,trait:trait.value,damage:damage.map(e=>e.value)};
  }, versions);
  assert.deepEqual(failures,[]);
  assert.deepEqual(result,{errors:[],prompts:[true,true,false],normal:"ranged",corrected:"both",rejected:true,effects:2,trait:-6,damage:[-6]});
  console.log("Versioned module imports, manual cast correction, target checks and Greater Arcane Protection passed.");
} finally {await browser.close();}
