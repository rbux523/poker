/**
 * Authoritative strategy, rules, math, and community discussion sources
 * linked directly from coaching feedback, reference charts, and documentation.
 */

export const STRATEGY_SOURCES = {
  rules_pokerstars: {
    id: 'rules_pokerstars',
    category: 'Official Rules',
    title: "PokerStars Learn — Texas Hold'em Rules",
    url: 'https://www.pokerstars.com/poker/learn/lesson/texas-holdem-rules/',
    summary: 'Official betting order, blinds, streets, and showdown rules.'
  },
  game_pokerstars: {
    id: 'game_pokerstars',
    category: 'Official Rules',
    title: "PokerStars — Texas Hold'em Overview",
    url: 'https://www.pokerstars.com/poker/games/texas-holdem/',
    summary: 'Core Texas Hold’em structure and hand-ranking fundamentals.'
  },
  preflop_6max_upswing: {
    id: 'preflop_6max_upswing',
    category: 'Preflop Strategy',
    title: 'Upswing Poker — Six-Handed Strategy & Position Charts',
    url: 'https://upswingpoker.com/6-handed-max-poker-strategy/',
    summary: 'Position-based opening ranges and raise-first-in discipline (adapted here for 7-handed tables).'
  },
  limpers_gtowizard: {
    id: 'limpers_gtowizard',
    category: 'Preflop Strategy',
    title: 'GTO Wizard — How to Handle Loose-Passive Limpers',
    url: 'https://blog.gtowizard.com/how-to-handle-loose-passive-limpers/',
    summary: 'Exploiting capped limping ranges with isolation raises and position awareness.'
  },
  multi_limpers_upswing: {
    id: 'multi_limpers_upswing',
    category: 'Preflop Strategy',
    title: 'Upswing Poker — Maximizing Winnings vs Multiple Limpers',
    url: 'https://upswingpoker.com/vs-multiple-limpers/',
    summary: 'Tightening isolation ranges vs multiple limpers, sizing up, and selective overlimping in position.'
  },
  multiway_preflop_upswing: {
    id: 'multiway_preflop_upswing',
    category: 'Preflop Strategy',
    title: 'Upswing Poker — Multiway Preflop Strategy & Squeezing Leaks',
    url: 'https://upswingpoker.com/multiway-pot-preflop-squeezing-leaks/',
    summary: 'Avoiding capped over-calls, multiway equity drop, and squeeze vulnerability.'
  },
  calling_stations_upswing: {
    id: 'calling_stations_upswing',
    category: 'Postflop & Exploitative',
    title: 'Upswing Poker — How to Beat Calling Stations',
    url: 'https://upswingpoker.com/calling-stations-poker-strategy/',
    summary: 'Cut bluffs drastically, value bet relentlessly and thinner, and respect rare raises.'
  },
  passive_tables_upswing: {
    id: 'passive_tables_upswing',
    category: 'Postflop & Exploitative',
    title: 'Upswing Poker — Strategies for Passive Poker Tables',
    url: 'https://upswingpoker.com/passive-poker-tables-strategy/',
    summary: 'Linear value-heavy betting ranges, pot control, and folding when passive players wake up.'
  },
  multiway_tips_gtowizard: {
    id: 'multiway_tips_gtowizard',
    category: 'Postflop & Exploitative',
    title: 'GTO Wizard — 10 Tips for Multiway Pots',
    url: 'https://blog.gtowizard.com/10-tips-multiway-pots-in-poker/',
    summary: 'Tighter continuing ranges, fewer bluffs, and respect for strong hands in multiway pots.'
  },
  ip_two_callers_gtowizard: {
    id: 'ip_two_callers_gtowizard',
    category: 'Postflop & Exploitative',
    title: 'GTO Wizard — Playing in Position Against Two Callers',
    url: 'https://blog.gtowizard.com/playing-in-position-against-two-callers/',
    summary: 'Lower c-bet frequency, smaller protective sizing, and checking back medium-strength pairs.'
  },
  quick_tips_upswing: {
    id: 'quick_tips_upswing',
    category: 'Postflop & Exploitative',
    title: 'Upswing Poker — 10 Quick Poker Strategy Tips',
    url: 'https://upswingpoker.com/quick-poker-tips-texas-holdem/',
    summary: 'Fundamental discipline: play tighter, respect position, and avoid passive calling leaks.'
  },
  pot_odds_pokerstars: {
    id: 'pot_odds_pokerstars',
    category: 'Poker Mathematics',
    title: 'PokerStars Learn — Pot Odds',
    url: 'https://www.pokerstars.com/poker/learn/lesson/pot-odds/',
    summary: 'Computing pot odds, required call equity, and implied odds tradeoffs.'
  },
  outs_pokerstars: {
    id: 'outs_pokerstars',
    category: 'Poker Mathematics',
    title: 'PokerStars Learn — Calculating Outs',
    url: 'https://www.pokerstars.com/poker/learn/lesson/calculating-outs/',
    summary: 'Counting clean outs, discounting dirty outs, and using the Rule of 4 and 2 cautiously.'
  },
  set_mining_pokernews: {
    id: 'set_mining_pokernews',
    category: 'Preflop Strategy',
    title: 'PokerNews — Set Mining 101: Do You Have the Right Odds?',
    url: 'https://www.pokernews.com/strategy/set-mining-101-do-you-have-the-right-odds-to-hit-your-set-35667.htm',
    summary: 'The ~11.8% flop-set frequency, 15–20x stack-to-call heuristic, implied odds, and reverse implied odds.'
  },
  limping_pokerstars: {
    id: 'limping_pokerstars',
    category: 'Preflop Strategy',
    title: 'PokerStars Learn — What Is Limping in Poker?',
    url: 'https://www.pokerstars.com/poker/learn/news/what-is-limping-in-poker/',
    summary: 'Distinguishing open-limping, overlimping, and discounted Small Blind completion.'
  },
  blinds_limpers_gtowizard: {
    id: 'blinds_limpers_gtowizard',
    category: 'Preflop Strategy',
    title: 'GTO Wizard — Attacking Limpers from the Blinds',
    url: 'https://blog.gtowizard.com/attacking-limpers-from-the-blinds/',
    summary: 'Small Blind completion vs. raising and Big Blind check/raise strategy against limpers.'
  },
  flush_draws_upswing: {
    id: 'flush_draws_upswing',
    category: 'Postflop & Exploitative',
    title: 'Upswing Poker — Flush Draw Strategy (Podcast Ep. 6)',
    url: 'https://upswingpoker.com/podcast/ep6-flush-draws/',
    summary: 'Nut flush draws vs. weak/dominated flush draws, monotone board caution, and pair+flush draw play.'
  },
  flush_turns_upswing: {
    id: 'flush_turns_upswing',
    category: 'Postflop & Exploitative',
    title: 'Upswing Poker — Playing Flush-Completing Turns',
    url: 'https://upswingpoker.com/playing-flush-completing-turns/',
    summary: 'Reassessing one-pair hands and overpairs when a flush completes, especially facing multiway aggression.'
  },
  river_strategy_upswing: {
    id: 'river_strategy_upswing',
    category: 'Postflop & Exploitative',
    title: 'Upswing Poker — River Strategy (Podcast Ep. 33)',
    url: 'https://upswingpoker.com/podcast/ep33-river-strategy/',
    summary: 'Evaluating value bets against an opponent’s calling range rather than their full range, and protecting showdown value.'
  },
  three_way_heuristics_gtowizard: {
    id: 'three_way_heuristics_gtowizard',
    category: 'Postflop & Exploitative',
    title: 'GTO Wizard — Monkey in the Middle: 3-Way Pot Heuristics',
    url: 'https://blog.gtowizard.com/monkey-in-the-middle-3-way-pot-heuristics/',
    summary: 'How having players behind and multiple callers tightens continuing ranges and increases defensive burden.'
  },
  reddit_limp_sc: {
    id: 'reddit_limp_sc',
    category: 'Community Discussion (Supplemental)',
    title: 'r/Poker_Theory — Limping Behind with Suited Connectors vs Multiple Limpers',
    url: 'https://www.reddit.com/r/Poker_Theory/comments/1jnhqzx/',
    summary: 'Community discussion on when deep-stack overlimping in position is defensible in passive games.'
  },
  reddit_critique_sc: {
    id: 'reddit_critique_sc',
    category: 'Community Discussion (Supplemental)',
    title: 'r/poker — Risks of Low Suited Connectors in Passive Multiway Pots',
    url: 'https://www.reddit.com/r/poker/comments/18y2age/',
    summary: 'Discussion of reverse implied odds, low-end straights, and dominated flushes multiway.'
  },
  reddit_passive_preflop: {
    id: 'reddit_passive_preflop',
    category: 'Community Discussion (Supplemental)',
    title: 'r/poker — Adjusting Preflop Strategy to a Passive Limping Table',
    url: 'https://www.reddit.com/r/poker/comments/1cuyxmg/',
    summary: 'Practical low-stakes adjustments when raises frequently go 4-way anyway.'
  },
  reddit_live_limping: {
    id: 'reddit_live_limping',
    category: 'Community Discussion (Supplemental)',
    title: 'r/poker — Limping Strategy in Live Low-Stakes Poker',
    url: 'https://www.reddit.com/r/poker/comments/13glp32/',
    summary: 'Debate over raise-or-fold discipline vs selective overlimping in live low-stakes games.'
  },
  reddit_home_game_preflop: {
    id: 'reddit_home_game_preflop',
    category: 'Community Discussion (Supplemental)',
    title: 'r/poker — Preflop Strategy in Loose, Passive Home Games',
    url: 'https://www.reddit.com/r/poker/comments/c4fydr/',
    summary: 'Anecdotal home-game discussion on raising strong hands for value while limping speculative pairs, suited connectors, and suited aces cheaply.'
  },
  reddit_sc_limp_tables: {
    id: 'reddit_sc_limp_tables',
    category: 'Community Discussion (Supplemental)',
    title: 'r/poker — Adjusting Suited Connector Strategy at Limp-Heavy Tables',
    url: 'https://www.reddit.com/r/poker/comments/12dwch7/',
    summary: 'Community discussion on seeing cheap multiway flops with suited connectors when raises rarely thin the field.'
  },
  reddit_family_pots: {
    id: 'reddit_family_pots',
    category: 'Community Discussion (Supplemental)',
    title: 'r/poker — Beating Home Games With Lots of Limpers and Family Pots',
    url: 'https://www.reddit.com/r/poker/comments/e9d4l4/',
    summary: 'Practical tips for family-pot home games: nut-making speculative hands preflop, relentless value betting when you connect, and disciplined folds when you miss.'
  },
  reddit_home_vpip_1: {
    id: 'reddit_home_vpip_1',
    category: 'Community Discussion (Supplemental)',
    title: 'r/poker — Home-Game VPIP & Playing Speculative Hands Against Limpers',
    url: 'https://www.reddit.com/r/poker/comments/102693s/',
    summary: 'Anecdotal home-game discussion comparing ~20–30% VPIP speculative participation against ultra-loose casual tables.'
  },
  reddit_home_vpip_2: {
    id: 'reddit_home_vpip_2',
    category: 'Community Discussion (Supplemental)',
    title: 'r/poker — Navigating Loose-Passive Friends’ Home Games',
    url: 'https://www.reddit.com/r/poker/comments/1chz06q/',
    summary: 'Community perspectives on balancing fun participation, selective overlimping, and strong postflop value discipline.'
  },
  reddit_home_vpip_3: {
    id: 'reddit_home_vpip_3',
    category: 'Community Discussion (Supplemental)',
    title: 'r/poker — Overlimping vs Raising in High-VPIP Casual Home Games',
    url: 'https://www.reddit.com/r/poker/comments/1hb3cz1/',
    summary: 'Anecdotal discussion on playing wider speculative overlimps in late position against passive opponents who rarely 3-bet.'
  }
};

export function getSources(ids = []) {
  return ids.map((id) => STRATEGY_SOURCES[id]).filter(Boolean);
}

export function getAllSources() {
  return Object.values(STRATEGY_SOURCES);
}
