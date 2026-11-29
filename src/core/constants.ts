// Ported from katrain/core/constants.py

import { version } from "../../package.json";

export const PROGRAM_NAME = "Katraineo";
/** The app's version, written into the SGF files it saves (AP[]): package.json's, which scripts/set-version.mjs sets. */
export const VERSION = version;
export const HOMEPAGE = "https://github.com/yongjer/katraineo";
export const ANALYSIS_FORMAT_VERSION = "1.0";

export const ADDITIONAL_MOVE_ORDER = 999;

export const PRIORITY_GAME_ANALYSIS = -100;
// a rank estimate is asked for, and its one-visit queries are quick: before the analysis of the game, after the rest
export const PRIORITY_RANK_ESTIMATE = -50;
export const PRIORITY_SWEEP = -10; // sweep is live, but slow, so deprioritize
export const PRIORITY_ALTERNATIVES = 100;
export const PRIORITY_EQUALIZE = 100;
export const PRIORITY_EXTRA_ANALYSIS = 100;
export const PRIORITY_DEFAULT = 1000; // new move, high pri
export const PRIORITY_EXTRA_AI_QUERY = 10_000;

export const REPORT_DT = 1;
export const PONDERING_REPORT_DT = 0.25;

export const SGF_INTERNAL_COMMENTS_MARKER = "ㅤ​";
export const SGF_SEPARATOR_MARKER = "ㅤㅤ";

export type Player = "B" | "W";
export const PLAYERS: Player[] = ["B", "W"];

export const PLAYER_HUMAN = "player:human";
export const PLAYER_AI = "player:ai";
export type PlayerType = typeof PLAYER_HUMAN | typeof PLAYER_AI;

export const PLAYING_NORMAL = "game:normal";
export const PLAYING_TEACHING = "game:teach";

export const MODE_PLAY = "play";
export const MODE_ANALYZE = "analyze";
export type UiMode = typeof MODE_PLAY | typeof MODE_ANALYZE;

export const AI_DEFAULT = "ai:default";
export const AI_HANDICAP = "ai:handicap";
export const AI_SCORELOSS = "ai:scoreloss";
export const AI_WEIGHTED = "ai:p:weighted";
export const AI_JIGO = "ai:jigo";
export const AI_ANTIMIRROR = "ai:antimirror";
export const AI_POLICY = "ai:policy";
export const AI_PICK = "ai:p:pick";
export const AI_LOCAL = "ai:p:local";
export const AI_TENUKI = "ai:p:tenuki";
export const AI_INFLUENCE = "ai:p:influence";
export const AI_TERRITORY = "ai:p:territory";
export const AI_RANK = "ai:p:rank";
export const AI_SIMPLE_OWNERSHIP = "ai:simple";
export const AI_SETTLE_STONES = "ai:settle";
export const AI_HUMAN = "ai:human";
export const AI_PRO = "ai:pro";

/** All strategies, in the order KaTrain recommends them (AI_STRATEGIES_RECOMMENDED_ORDER). */
export const AI_STRATEGIES_AVAILABLE = [
  AI_DEFAULT,
  AI_HUMAN,
  AI_PRO,
  AI_RANK,
  AI_HANDICAP,
  AI_SIMPLE_OWNERSHIP,
  AI_SCORELOSS,
  AI_POLICY,
  AI_WEIGHTED,
  AI_JIGO,
  AI_ANTIMIRROR,
  AI_PICK,
  AI_LOCAL,
  AI_TENUKI,
  AI_TERRITORY,
  AI_INFLUENCE,
] as const;

/** Strategies that need KataGo's human-like model (engine.humanlike_model). */
export const AI_STRATEGIES_HUMAN_MODEL: string[] = [AI_HUMAN, AI_PRO];

export const AI_STRENGTH: Record<string, number> = {
  [AI_DEFAULT]: 9,
  [AI_ANTIMIRROR]: 9,
  [AI_POLICY]: 5,
  [AI_JIGO]: NaN,
  [AI_SCORELOSS]: -4,
  [AI_WEIGHTED]: -4,
  [AI_PICK]: -7,
  [AI_LOCAL]: -4,
  [AI_TENUKI]: -7,
  [AI_INFLUENCE]: -7,
  [AI_TERRITORY]: -7,
  [AI_RANK]: NaN,
  [AI_SIMPLE_OWNERSHIP]: 2,
  [AI_SETTLE_STONES]: 2,
  [AI_HUMAN]: NaN,
  [AI_PRO]: NaN,
};

export const CALIBRATED_RANK_ELO: [number, number][] = [
  [-21.679482223451032, 18],
  [42.60243194422105, 17],
  [106.88434611189314, 16],
  [171.16626027956522, 15],
  [235.44817444723742, 14],
  [299.7300886149095, 13],
  [364.0120027825817, 12],
  [428.2939169502538, 11],
  [492.5758311179259, 10],
  [556.8577452855981, 9],
  [621.1396594532702, 8],
  [685.4215736209424, 7],
  [749.7034877886144, 6],
  [813.9854019562865, 5],
  [878.2673161239586, 4],
  [942.5492302916308, 3],
  [1006.8311444593029, 2],
  [1071.113058626975, 1],
  [1135.3949727946472, 0],
  [1199.6768869623193, -1],
  [1263.9588011299913, -2],
  [1700, -4],
];

export const AI_WEIGHTED_ELO: [number, number][] = [
  [0.5, 1591.5718897531551],
  [1.0, 1269.9896556526198],
  [1.25, 1042.25179764667],
  [1.5, 848.9410084463602],
  [1.75, 630.1483212024823],
  [2, 575.3637091858013],
  [2.5, 410.9747543504796],
  [3.0, 219.8667371799533],
];

export const AI_SCORELOSS_ELO: [number, number][] = [
  [0.0, 539],
  [0.05, 625],
  [0.1, 859],
  [0.2, 1035],
  [0.3, 1201],
  [0.4, 1299],
  [0.5, 1346],
  [0.75, 1374],
  [1.0, 1386],
];

export type EloGrid = [number[], number[], number[][]];
const PICK_FRACS = [0.0, 0.05, 0.1, 0.2, 0.3, 0.5, 0.75, 1.0];
const PICK_NS = [0, 5, 10, 15, 25, 50];

export const AI_LOCAL_ELO_GRID: EloGrid = [
  PICK_FRACS,
  PICK_NS,
  [
    [-204.0, 791.0, 1154.0, 1372.0, 1402.0, 1473.0, 1700.0, 1700.0],
    [174.0, 1094.0, 1191.0, 1384.0, 1435.0, 1522.0, 1700.0, 1700.0],
    [619.0, 1155.0, 1323.0, 1390.0, 1450.0, 1558.0, 1700.0, 1700.0],
    [975.0, 1289.0, 1332.0, 1401.0, 1461.0, 1575.0, 1700.0, 1700.0],
    [1344.0, 1348.0, 1358.0, 1467.0, 1477.0, 1616.0, 1700.0, 1700.0],
    [1425.0, 1474.0, 1489.0, 1524.0, 1571.0, 1700.0, 1700.0, 1700.0],
  ],
];
export const AI_TENUKI_ELO_GRID: EloGrid = [
  PICK_FRACS,
  PICK_NS,
  [
    [47.0, 335.0, 530.0, 678.0, 830.0, 1070.0, 1376.0, 1700.0],
    [99.0, 469.0, 546.0, 707.0, 855.0, 1090.0, 1413.0, 1700.0],
    [327.0, 513.0, 605.0, 745.0, 875.0, 1110.0, 1424.0, 1700.0],
    [429.0, 519.0, 620.0, 754.0, 900.0, 1130.0, 1435.0, 1700.0],
    [492.0, 607.0, 682.0, 797.0, 1000.0, 1208.0, 1454.0, 1700.0],
    [778.0, 830.0, 909.0, 949.0, 1169.0, 1461.0, 1483.0, 1700.0],
  ],
];
export const AI_TERRITORY_ELO_GRID: EloGrid = [
  PICK_FRACS,
  PICK_NS,
  [
    [34.0, 383.0, 566.0, 748.0, 980.0, 1264.0, 1527.0, 1700.0],
    [131.0, 450.0, 586.0, 826.0, 995.0, 1280.0, 1537.0, 1700.0],
    [291.0, 517.0, 627.0, 850.0, 1010.0, 1310.0, 1547.0, 1700.0],
    [454.0, 526.0, 696.0, 870.0, 1038.0, 1340.0, 1590.0, 1700.0],
    [491.0, 603.0, 747.0, 890.0, 1050.0, 1390.0, 1635.0, 1700.0],
    [718.0, 841.0, 1039.0, 1076.0, 1332.0, 1523.0, 1700.0, 1700.0],
  ],
];
export const AI_INFLUENCE_ELO_GRID: EloGrid = [
  PICK_FRACS,
  PICK_NS,
  [
    [217.0, 439.0, 572.0, 768.0, 960.0, 1227.0, 1449.0, 1521.0],
    [302.0, 551.0, 580.0, 800.0, 1028.0, 1257.0, 1470.0, 1529.0],
    [388.0, 572.0, 619.0, 839.0, 1077.0, 1305.0, 1490.0, 1561.0],
    [467.0, 591.0, 764.0, 878.0, 1097.0, 1390.0, 1530.0, 1591.0],
    [539.0, 622.0, 815.0, 953.0, 1120.0, 1420.0, 1560.0, 1601.0],
    [772.0, 912.0, 958.0, 1145.0, 1318.0, 1511.0, 1577.0, 1623.0],
  ],
];
export const AI_PICK_ELO_GRID: EloGrid = [
  PICK_FRACS,
  PICK_NS,
  [
    [-533.0, -515.0, -355.0, 234.0, 650.0, 1147.0, 1546.0, 1700.0],
    [-531.0, -450.0, -69.0, 347.0, 670.0, 1182.0, 1550.0, 1700.0],
    [-450.0, -311.0, 140.0, 459.0, 693.0, 1252.0, 1555.0, 1700.0],
    [-365.0, -82.0, 265.0, 508.0, 864.0, 1301.0, 1619.0, 1700.0],
    [-113.0, 273.0, 363.0, 641.0, 983.0, 1486.0, 1700.0, 1700.0],
    [514.0, 670.0, 870.0, 1128.0, 1305.0, 1550.0, 1700.0, 1700.0],
  ],
];

export const TOP_MOVE_DELTA_SCORE = "top_move_delta_score";
export const TOP_MOVE_SCORE = "top_move_score";
export const TOP_MOVE_DELTA_WINRATE = "top_move_delta_winrate";
export const TOP_MOVE_WINRATE = "top_move_winrate";
export const TOP_MOVE_VISITS = "top_move_visits";
export const TOP_MOVE_NOTHING = "top_move_nothing";
export const TOP_MOVE_OPTIONS = [
  TOP_MOVE_SCORE,
  TOP_MOVE_DELTA_SCORE,
  TOP_MOVE_WINRATE,
  TOP_MOVE_DELTA_WINRATE,
  TOP_MOVE_VISITS,
  TOP_MOVE_NOTHING,
] as const;
export type TopMoveOption = (typeof TOP_MOVE_OPTIONS)[number];
