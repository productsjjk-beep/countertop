/* Shared presentation helpers are defined in sports-scoreboard.js. */
Tile("sports-upcoming", {
  title:"Upcoming games", cat:"Sports", cls:"m-kh-upcoming", every:300, size:[18, 12, 10, 7], feeds:["team"],
  desc:"The next games for your selected favorite teams in chronological order.",
  settings:{teams:{type:"source", kind:"teams", multi:true, label:"Teams", default:[]}, count:{type:"int", label:"Games to show", default:5, min:1, max:12}, details:{type:"bool", label:"Show venue and broadcast", default:true}},
  has(){ return true; },
  render(el){
    const rows = khSportsRows(this, true).filter(row => !row.game.live), teams = khSportsData(this);
    let h = '<h3>Upcoming games</h3>';
    if (!rows.length) h += '<div class="empty">No upcoming games are scheduled</div>';
    rows.slice(0, this.s.count || 5).forEach(({team, game}) => {
      h += '<div class="kh-row"><div class="kh-team">' + khSportsLogo(team.logo || game.logo, team.team) + esc(teamShort(team.team)) + '</div><div class="kh-score">' + esc(khSportsTime(game)) + '</div><div class="kh-opponent">' + (game.home ? "vs. " : "@ ") + esc(game.opp) + (game.rank && game.rank.opponent ? ' <small>#' + esc(game.rank.opponent) + '</small>' : '') + '</div>' + (this.s.details !== false && khSportsMeta(game) ? '<div class="kh-meta">' + esc(khSportsMeta(game)) + '</div>' : '') + '</div>';
    });
    if (teams.some(team => team.stale)) h += '<div class="kh-stale">Showing the last available update</div>';
    el.innerHTML = h;
  }
});
