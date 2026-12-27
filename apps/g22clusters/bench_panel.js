// SPDX-License-Identifier: GPL-3.0-or-later
'use strict';
// The iDrive 7 service may call a target idle even while Dcsm2 is down.
// Check one complete current report. Never combine partial status messages.
function readReport(text, app, running, seenPanel, ready) {
  const lines = String(text || '').split(/\r?\n/);
  const panels = lines.filter(l => /^target panel:/.test(l));
  const service = lines.filter(l => /^dcsm: Dcsm2 /.test(l));
  const table = lines.filter(l => /^dcsm: since start: /.test(l));
  if (service.some(l => /^dcsm: Dcsm2 not available\b/.test(l)) ||
      panels.some(l => / 1920x720: unavailable\b/.test(l)))
    return {loss:true, issue:'Display service or panel unavailable.'};
  const up = service.length === 1 &&
    /^dcsm: Dcsm2 available for (\d+) s; subscription: (.+)$/.exec(service[0]);
  if (!up || !up[2].split(', ').every(s => /^(the eventgroup|event 0x[\da-f]{4}) accepted$/.test(s)))
    return {issue:'Waiting for confirmed display service subscriptions.'};
  if (table.length !== 1 || !/; last slot table \d+ s ago$/.test(table[0]))
    return {issue:'Waiting for a display slot table.'};
  if (panels.length !== 1) return {issue:'Waiting for one panel status.'};
  const panel = /^target panel: slot 0x[\da-f]+ scene 0x[\da-f]+ 1920x720: (.+)$/.exec(panels[0]);
  if (!panel) return {issue:'Waiting for a 1920 x 720 panel report.'};
  for (const l of lines) {
    const layer = /^layer \d+ .*? of (.+?) on panel,/.exec(l);
    if ((layer && (!running || layer[1] !== app)) || /^scene \d+ of .+ on panel:/.test(l))
      return {issue:'Other panel content reported. Keep BMW original.'};
  }
  const idle = /^idle(?:; scene published)?$/.test(panel[1]);
  const shown = /^shown \(us\); rendered(?:: renderer .+ subscribed for \d+ s)?$/.test(panel[1]);
  const checking = /^shown \(us\); renderer not subscribed for \d+ ms$/.test(panel[1]);
  if (!(idle && !seenPanel) && !(running && (shown || (!ready && checking))))
    return {issue:'Panel state inconsistent with parked check.'};
  return {issue:'', uptime:Number(up[1]), idle};
}

// The renderer uses -1 when no retry is pending. Zero means a retry is due now.
function idleEvent(state, holder, reason, rendering, retry, flagsOK) {
  return state === 'idle' && holder === 'none' && reason === '' &&
    rendering === 'none' && retry === -1 && flagsOK === true;
}

module.exports = {readReport, idleEvent};
