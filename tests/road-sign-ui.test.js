import test from 'node:test';
import assert from 'node:assert/strict';
import {signVisual,roadSignView,roadSignPanel} from '../js/road-sign-ui.js';
const fix={lat:39,lon:-94}, state={gps:'ok',routeState:'on_route',alongM:100};
const signs=[
 {id:1,lat:39.001,lon:-94,type:'give_way'},
 {id:2,lat:39.002,lon:-94,type:'traffic_signals'},
 {id:3,lat:39.003,lon:-94,type:'stop'},
 {id:4,lat:40,lon:-94,type:'stop'},
 {id:5,lat:39,lon:-94,type:'anything'},
];
const road={current:()=>({limit:35,signs:signs.slice(1,3)}),signsNear:()=>[...signs,signs[0]],status:()=>({state:'partial',ageMs:120000})};
test('yield uses distinct inverted triangle; traffic light is neutral and unknown signs are not mislabelled',()=>{
 assert.match(signVisual('give_way').html,/road-yield/);
 assert.match(signVisual('give_way').html,/YIELD/);
 assert.match(signVisual('traffic_signals').html,/road-signal/);
 assert.equal(signVisual('anything'),null);
});
test('UI consumes tracker output only, dedupes local map markers and supplies 600 m horizon',()=>{
 const tracker={ahead:(along,candidates,options)=>{
   assert.equal(along,100);assert.deepEqual(options,{aheadM:600,behindM:0});
   assert.deepEqual(candidates.map(s=>s.id),[1,2,3]);
   return [{...candidates[0],distM:90,direction:'unknown'},{...candidates[2],distM:200,direction:'matches',allWay:true}];
 }};
 const view=roadSignView({road,tracker,fix,state});
 assert.equal(view.limit,35);assert.deepEqual(view.mapSigns.map(s=>s.id),[1,2,3]);assert.deepEqual(view.upcoming.map(s=>s.id),[1,3]);
 const html=roadSignPanel(view);assert.match(html,/Yield sign/);assert.match(html,/All-way stop/);assert.match(html,/Direction unknown/);assert.match(html,/Partial map coverage/);assert.match(html,/Local cache 2 min old/);assert.doesNotMatch(html,/Traffic light/);
});
test('GPS loss, route switch and demo do not show stale or fabricated upcoming signs',()=>{
 const tracker={ahead(){throw Error('should not be called')}};
 for(const opts of [{state:{...state,gps:'lost'}},{routeMatches:false},{demo:true},{state:{...state,routeState:'uncertain'}}]){
   const view=roadSignView({road,tracker,fix,state,...opts});
   assert.deepEqual(view.upcoming,[]);assert.equal(view.limit,null);
   assert.doesNotMatch(roadSignPanel(view),/No upcoming mapped signs found/);
 }
});
test('older engine keeps map markers without claiming a route-aware list',()=>{
 const view=roadSignView({road:{current:()=>({limit:35,signs:[signs[1]]})},fix,state});
 assert.equal(view.mapSigns.length,1);assert.equal(view.upcoming.length,0);assert.match(roadSignPanel(view),/Upcoming-sign data unavailable/);
});
test('ready empty result explicitly refers only to mapped signs; retry state is visible',()=>{
 assert.match(roadSignPanel({upcoming:[],status:{state:'ready',ageMs:500}}),/No upcoming mapped signs found/);
 assert.match(roadSignPanel({upcoming:[],status:{state:'retrying',ageMs:null}}),/retrying/);
});
test('integration with Claude sign tracker when available',async t=>{
 const engine=await import('../js/roadinfo.js');
 if(!engine.createSignTracker)return t.skip('Claude road-awareness engine not merged yet');
 const geometry=[[39,-94],[39.006,-94]],route={geometry,coords:geometry};
 const tracker=engine.createSignTracker(route);
 const mapSigns=[{id:1,lat:39.001,lon:-94,type:'give_way',ways:[{bearing:0,oneway:1}],dir:'forward'},
 {id:2,lat:39.002,lon:-94,type:'traffic_signals',ways:[{bearing:90,oneway:0}]},
 {id:3,lat:39.003,lon:-94,type:'stop',ways:[{bearing:0,oneway:1}],dir:'forward'}];
 const view=roadSignView({road:{current:()=>({limit:35,signs:[]}),signsNear:()=>mapSigns,status:()=>({state:'ready',ageMs:100})},
  tracker,fix,state:{...state,alongM:0}});
 assert.deepEqual(view.upcoming.map(g=>g.type),['give_way','stop']);
 assert.doesNotMatch(roadSignPanel(view),/Traffic light/);
});

test('railroad crossing has distinct icon and mapped gates only when known',()=>{
 const crossing={id:9,lat:39.001,lon:-94,type:'level_crossing',distM:90,direction:'matches',gates:true};
 assert.match(signVisual(crossing.type).html,/road-crossing/);
 assert.match(roadSignPanel({upcoming:[crossing],status:{state:'ready'}}),/Mapped gates · not live/);
 for(const gates of [false,null,undefined]) assert.doesNotMatch(roadSignPanel({upcoming:[{...crossing,gates}],status:{state:'ready'}}),/Mapped gates/);
});

test('missing or distant route sign annotations do not hide unavailable road-data status',()=>{
 const unavailable={current:()=>({limit:null,signs:[]}),signsNear:()=>[],status:()=>({state:'retrying',ageMs:null})};
 const routeSign={id:'route:stop',type:'stop',lat:39.01,lon:-94,atM:1100,direction:'matches',source:'route'};
 for(const routeSigns of [[],[routeSign]]){
   const view=roadSignView({road:unavailable,tracker:{ahead:()=>[]},fix,state,route:{routeSigns,speedLimits:[{fromM:0,toM:2000,limit:35}]}});
   assert.equal(view.limit,35);
   assert.equal(view.upcoming.length,0);
   assert.equal(view.status.state,'retrying');
   assert.match(roadSignPanel(view),/Road data unavailable/);
 }
});
