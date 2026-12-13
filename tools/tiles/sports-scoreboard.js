/* Favorite-team scoreboards. These tiles use the same server feed as Team, so several
   cards never multiply ESPN requests or expose a provider address to the display. */
function khSportsData(tile){
  const all = tile.feed("teams") || {}, chosen = tile.s.teams || [];
  const ids = chosen.length ? chosen : Object.keys(all);
  return ids.map(id => all[id]).filter(Boolean);
}
function khSportsLogo(url, label){
  try{ const u = new URL(url); if (u.protocol === "https:" && (u.hostname === "espncdn.com" || u.hostname.endsWith(".espncdn.com"))) return '<img class="kh-sports-logo" src="' + esc(u.href) + '" alt="' + esc(label || "") + '">'; }catch(e){}
  return "";
}
function khSportsScore(game){ return (game && game.us != null ? game.us : "—") + "–" + (game && game.them != null ? game.them : "—"); }
function khSportsTime(game){
  if (!game) return "";
  if (game.live) return khSportsScore(game) + (game.clock ? " · " + game.clock : "");
  if (game.canceled || game.postponed) return game.status || (game.canceled ? "Canceled" : "Postponed");
  const d = new Date(game.date), status = String(game.status || "");
  if (!game.date || isNaN(d) || /\b(tbd|tba|time to be announced)\b/i.test(status)) return status || "Time TBD";
  return d.toLocaleDateString([], {weekday:"short", month:"short", day:"numeric"}) + " · " + fmtTime(d);
}
function khSportsMeta(game){ return [game.venue, game.broadcast].filter(Boolean).join(" · "); }
function khSportsRows(tile, includeLive){
  const rows = [], seen = new Set();
  for (const team of khSportsData(tile)) for (const game of (team.upcoming || [])){
    if (!game || game.canceled || (!includeLive && game.live)) continue;
    const key = game.id ? team.league + ":" + game.id : team.team + ":" + game.date + ":" + game.opp;
    if (seen.has(key)) continue;
    seen.add(key); rows.push({team, game});
  }
  return rows.sort((a, b) => new Date(a.game.date) - new Date(b.game.date));
}

Tile("sports-scoreboard", {
  title:"Live scoreboard", cat:"Sports", cls:"m-kh-scoreboard", every:30, size:[18, 10, 10, 6], feeds:["team"],
  desc:"Live scores for your selected favorite teams, with the next game when none is in progress.",
  settings:{teams:{type:"source", kind:"teams", multi:true, label:"Teams", default:[]}, count:{type:"int", label:"Teams to show", default:4, min:1, max:12}},
  has(){ return true; },
  urgent(){ return khSportsRows(this, true).some(row => row.game.live); },
  render(el){
    const teams = khSportsData(this), live = khSportsRows(this, true).filter(row => row.game.live), rows = live.length ? live : teams.map(team => ({team, game:team.next})).filter(row => row.game);
    let h = '<h3>Live scoreboard</h3>';
    if (!rows.length) h += '<div class="empty">No games are live right now</div>';
    rows.slice(0, this.s.count || 4).forEach(({team, game}) => {
      const status = game.live ? '<span class="kh-live">LIVE</span> ' + esc(khSportsTime(game)) : esc(khSportsTime(game));
      h += '<div class="kh-row"><div class="kh-team">' + khSportsLogo(team.logo || game.logo, team.team) + esc(teamShort(team.team)) + '</div><div class="kh-score">' + status + '</div><div class="kh-opponent">' + (game.home ? "vs. " : "@ ") + esc(game.opp) + (game.rank && game.rank.opponent ? ' <small>#' + esc(game.rank.opponent) + '</small>' : '') + '</div>' + (khSportsMeta(game) ? '<div class="kh-meta">' + esc(khSportsMeta(game)) + '</div>' : '') + '</div>';
    });
    if (teams.some(team => team.stale)) h += '<div class="kh-stale">Showing the last available update</div>';
    el.innerHTML = h;
  }
});
