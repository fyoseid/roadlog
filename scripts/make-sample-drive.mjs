// Claude, step 2: writes a sample drive recording (the same format the iPhone recorder saves) from a
// golden test drive, so the replay tests have something to play until a real drive is recorded.
// Real recordings go in ios/RoadlogKit/Tests/RoadlogKitTests/Resources/drives/ next to it.
import {readFileSync, writeFileSync} from 'node:fs';
const golden = JSON.parse(readFileSync('ios/RoadlogKit/Tests/RoadlogKitTests/Resources/golden.json', 'utf8'));
const sc = golden.scenarios.find(s => s.name === 'stop on the way, reroute keeps remaining stops');
const events = sc.events.map((e, i) => e.fix
  ? {fix: e.fix, said: sc.expected.outputs[i]?.say ?? []}
  : {reroute: {from: e.reroute.from, heading: e.reroute.heading}});
const responses = Array(1 + events.filter(e => e.reroute).length).fill({status: 200, body: JSON.stringify(sc.response)});
const rec = {version: 1, startedAt: 1800000000000, traffic: true, synthetic: true,
  plan: {from: sc.plan.from, to: sc.plan.to, stops: sc.plan.stops || [], roundTrip: !!sc.plan.roundTrip, avoid: [], routeIndex: 0, destName: sc.destName ?? 'Work'},
  responses, events};
writeFileSync('ios/RoadlogKit/Tests/RoadlogKitTests/Resources/drives/sample-stop-reroute.json', JSON.stringify(rec) + '\n');
console.log('wrote sample-stop-reroute.json:', events.length, 'events,', responses.length, 'responses');
