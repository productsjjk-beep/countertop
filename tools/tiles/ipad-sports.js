/* Full-page favorite-team board.  This deliberately reads the same validated
   shared ESPN-backed feed as the compact sports tiles, without sharing helpers. */
function ipadSportsTeams(tile){
  const all = tile.feed("teams") || {}, chosen = tile.s.teams || [], ids = chosen.length ? chosen : Object.keys(all);
  return ids.map(id => all[id]).filter(Boolean);
}
function ipadSportsLogo(url, label, esc){
  try{ const u = new URL(url); if (u.protocol === "https:" && (u.hostname === "espncdn.com" || u.hostname.endsWith(".espncdn.com"))) return '<img src="' + esc(u.href) + '" alt="' + esc(label || "") + '">'; }catch(e){}
  return "";
}
function ipadSportsScore(game){ return (game && game.us != null ? game.us : "—") + "–" + (game && game.them != null ? game.them : "—"); }
function ipadSportsWhen(game, locale){
  if (!game) return "";
  if (game.live) return ipadSportsScore(game) + (game.clock ? " · " + game.clock : "");
  if (game.canceled || game.postponed) return game.status || (game.canceled ? "Canceled" : "Postponed");
  const date = new Date(game.date), status = String(game.status || "");
  if (!game.date || isNaN(date) || /\b(tbd|tba|time to be announced)\b/i.test(status)) return status || "Time TBD";
  return date.toLocaleDateString(locale || [], {weekday:"short", month:"short", day:"numeric"}) + " · " + date.toLocaleTimeString(locale || [], {hour:"numeric", minute:"2-digit"});
}
function ipadSportsGameRows(team){
  const rows = [team && team.next].concat(team && team.upcoming || []).filter(Boolean), seen = new Set();
  return rows.filter(game => { const key = game.id || [game.date, game.opp, game.home].join(":"); if (seen.has(key)) return false; seen.add(key); return true; }).sort((a, b) => new Date(a.date) - new Date(b.date));
}
Tile("ipad-sports", {
  api:1, uses:["feeds"], title:"Sports", cat:"Sports", cls:"m-ipad-sports", card:false, every:30, size:[48, 32, 20, 16], feeds:["team"],
  desc:"A readable full-page board for favorite teams, live scores, results and upcoming broadcasts.",
  settings:{teams:{type:"source", kind:"teams", multi:true, label:"Teams", default:[]}, count:{type:"int", label:"Upcoming games per team", default:3, min:1, max:8}},
  css:`.m-ipad-sports{display:flex;flex-direction:column;gap:16px;min-height:0;overflow:auto;padding:clamp(4px,1vw,16px)}.m-ipad-sports h3{margin:0;font-size:clamp(30px,3.1vw,48px)}.is-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:14px}.is-team{border:1px solid var(--line);border-radius:18px;background:var(--inset);padding:18px;display:flex;flex-direction:column;gap:14px}.is-team-head{display:flex;align-items:center;gap:12px}.is-logo{width:54px;height:54px;display:grid;place-items:center;flex:none}.is-logo img{width:100%;height:100%;object-fit:contain}.is-team-head h4{font-size:26px;margin:0}.is-team-head small{display:block;color:var(--dim);font-size:16px;margin-top:2px}.is-live,.is-game{border-top:1px solid var(--line);padding-top:12px;display:grid;gap:5px}.is-live{border:1px solid color-mix(in srgb,var(--accent) 55%,var(--line));border-radius:12px;padding:12px;background:color-mix(in srgb,var(--accent) 11%,var(--inset))}.is-live b{color:var(--accent);letter-spacing:.07em;font-size:16px}.is-match{font-size:22px;font-weight:700}.is-score{font-size:clamp(27px,3vw,42px);font-weight:700}.is-game time,.is-game small,.is-result small{color:var(--dim);font-size:16px}.is-result{padding:11px 0;border-top:1px solid var(--line);display:grid;grid-template-columns:1fr auto;gap:5px}.is-result b{font-size:20px}.is-meta{color:var(--dim);font-size:16px}.is-stale{color:var(--warn,#d99b50);font-size:16px}.m-ipad-sports.narrow .is-grid{grid-template-columns:1fr}@media (max-width:900px),(orientation:portrait){.m-ipad-sports .is-grid{grid-template-columns:1fr}.m-ipad-sports h3{font-size:30px}}`,
  has(){ return true; },
  urgent(){ return ipadSportsTeams(this).some(team => ipadSportsGameRows(team).some(game => game.live)); },
  render(el){
    const esc = value => this.esc(value), tr = (text, values) => this.t(text, values), teams = ipadSportsTeams(this), count = Math.max(1, Math.min(8, Number(this.s.count) || 3));
    const cards = teams.map(team => {
      const games = ipadSportsGameRows(team), live = games.filter(game => game.live), next = games.filter(game => !game.live && !game.done && !game.canceled && !game.postponed).slice(0, count), last = team.last;
      const logo = ipadSportsLogo(team.logo, team.team, esc);
      const nextGame = live[0] || next[0], rank = nextGame && nextGame.rank && nextGame.rank.team;
      const label = (rank ? "#" + rank + " " : "") + (team.team || tr("Team"));
      const liveHtml = live.map(game => '<section class="is-live"><b>' + esc(tr("LIVE")) + '</b><div class="is-match">' + esc(game.home ? tr("vs. {team}", {team:game.opp || tr("Opponent")}) : tr("at {team}", {team:game.opp || tr("Opponent")})) + (game.rank && game.rank.opponent ? " · #" + esc(game.rank.opponent) : "") + '</div><div class="is-score">' + esc(ipadSportsWhen(game, this.locale)) + '</div>' + (game.venue || game.broadcast ? '<small class="is-meta">' + esc([game.venue, game.broadcast].filter(Boolean).join(" · ")) + '</small>' : "") + '</section>').join("");
      const nextHtml = next.map(game => '<section class="is-game"><b class="is-match">' + esc(game.home ? tr("vs. {team}", {team:game.opp || tr("Opponent")}) : tr("at {team}", {team:game.opp || tr("Opponent")})) + (game.rank && game.rank.opponent ? " · #" + esc(game.rank.opponent) : "") + '</b><time>' + esc(ipadSportsWhen(game, this.locale)) + '</time>' + (game.venue || game.broadcast ? '<small>' + esc([game.venue, game.broadcast].filter(Boolean).join(" · ")) + '</small>' : "") + '</section>').join("");
      const result = last ? '<section class="is-result"><div><b>' + esc(tr("Last: {team}", {team:last.home ? tr("vs. {team}", {team:last.opp || tr("Opponent")}) : tr("at {team}", {team:last.opp || tr("Opponent")})})) + '</b><small>' + esc(last.status || (last.winner === true ? tr("Win") : last.winner === false ? tr("Loss") : tr("Final"))) + '</small></div><strong class="is-score">' + esc(ipadSportsScore(last)) + '</strong></section>' : "";
      return '<article class="is-team"><header class="is-team-head"><div class="is-logo">' + logo + '</div><div><h4>' + esc(label) + '</h4><small>' + esc(team.league || "") + '</small></div></header>' + liveHtml + result + (nextHtml || (!liveHtml && !result ? '<div class="empty">' + esc(tr("No games are scheduled")) + '</div>' : "")) + (team.stale ? '<div class="is-stale">' + esc(tr("Showing the last available update")) + '</div>' : "") + '</article>';
    }).join("");
    el.innerHTML = '<h3>' + esc(this.name) + '</h3><div class="is-grid">' + (cards || '<div class="empty">' + esc(tr("Connect favorite teams in Setup → Teams")) + '</div>') + '</div>';
    el.classList.toggle("narrow", el.clientWidth < 900);
  }
});
