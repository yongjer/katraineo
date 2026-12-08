# Theme files

A theme file changes the colors of Katraineo: the windows and panels, the board, the graph, and the evaluation of the
moves (the dots and the top moves). It can also choose a board and a stone style and how the territory is shown, or
bring its own pictures of the board and the stones, its own sounds and font, and keyboard shortcuts.
[`themes/forest.json`](themes/forest.json) is an example to start
from. [KaTrain's themes](#katrains-themes) work too.

## Using a theme

* **Import:** *Settings* (<kbd>F8</kbd>) → *Appearance* → *Theme* → *Import…* and pick the `.json` file, or the `.zip`
  when the theme has pictures, sounds or a font. Katraineo keeps a copy: in its data folder as `themes.json` (on the web version, in the
  browser's local storage), so the original can go. Large pictures are made smaller in the copy. Importing a theme with the name of one imported before replaces it; *Remove* forgets the theme shown.
* **The themes folder (desktop):** put the file in the `themes` folder of the app's data folder, which the *Theme*
  setting names; Katraineo makes it on its first start. ↻ reads the folder again, without a restart. The data folder
  is `io.github.yongjer.katraineo`:
  * macOS: in `~/Library/Application Support/`.
  * Windows: in `%APPDATA%`.
  * Linux: in `~/.local/share/`.

Theme files are listed after *Dark*, *Light* and *System*, by name, and apply when you press *Apply*. Choosing one that
names a board or stone style or how the territory is shown, or has pictures, chooses those too; you can change them
afterwards. A theme's pictures are *The theme's picture* under *Board* and *Stones*.

## The format

```json
{
  "name": "Forest",
  "description": "Dark greens, a wood board and slate and shell stones.",
  "author": "you",
  "base": "dark",
  "board": "wood",
  "stones": "slate-shell",
  "colors": {
    "bg": "#1d2b24",
    "box": "#263a30",
    "board": "#c99a5b"
  },
  "eval": ["#6b2f8a", "#c8341f", "#e57b26", "#e8d33a", "#93c947", "#2a8f4e"]
}
```

Every key is optional:

| Key | What it is |
| --- | --- |
| `name` | What the *Theme* setting calls it (the file's name when there is none). Two themes cannot have the same name; the themes folder's come first. |
| `description`, `author` | For people reading the file; Katraineo does not show them. |
| `base` | `dark` (the default) or `light`: the built-in theme whose colors it starts from. Its colors are the ones it does not set. |
| `board` | A board style: `classic`, `wood`, `light` or `gray`. |
| `stones` | A stone style: `classic`, `slate-shell` or `flat`. |
| `territory` | How the expected territory is drawn: `blended`, `shaded`, `marks` or `blocks`. |
| `stoneMarks` | Which stones get a mark that says whose they are: `weak` (those expected to die), `all` or `none`. |
| `images` | [Pictures](#pictures) of the `board` and of the `black` and `white` stones. |
| `stoneSize` | How wide the pictures of the stones are, from 0.5 to 1.5; 1 (the default) is the distance between two lines. |
| `sounds` | Its own [sounds](#sounds), in place of the app's. |
| `font` | Its own [font](#font), for all the text of the app. |
| `shortcuts` | [Keys](#keyboard-shortcuts) for the actions it names, in place of their defaults. |
| `colors` | Colors by name, from the list below. |
| `eval` | Six colors for the evaluation of a move, from the worst mistake to the best move (the classes of *point loss threshold* in the teacher settings). They replace the normal colors while the theme is chosen; the colorblind-friendly palette stays as it is. |

### Colors

| Name | Where |
| --- | --- |
| `bg` | the window behind everything |
| `box`, `box-light` | panels and dialogs, and their borders and raised parts |
| `text`, `muted` | text, and quieter text (labels, hints) |
| `accent`, `accent-text`, `focus` | the yellow of active buttons; the accent as text; the ring around what has the keyboard's focus |
| `orange`, `danger`, `error-text` | warnings; destructive buttons; error messages |
| `score`, `winrate`, `points-lost` | the series of the graph and the stats |
| `graph-b`, `graph-w`, `graph-mid` | the graph's halves (Black ahead, White ahead) and its middle line |
| `tree-line` | the lines of the move tree |
| `viz-series`, `viz-context` | the charts of *Progress* |
| `board`, `board-approx` | the board, and the board under the text of hints |
| `board-line`, `board-coord` | the lines and the coordinates of the board |

A color is hex (`#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`), or `rgb()`, `rgba()`, `hsl()` or `hsla()` of numbers, such as
`rgb(30 40 50 / 80%)`. Names (`red`), `var()` and `url()` are not taken: a theme cannot load anything.

Keep text readable: `text` against `bg` and `box` needs a contrast of at least 4.5:1, and `muted` too, as it is used
for small text.

### Pictures

A theme with pictures is a `.zip` of the theme file and the pictures it names:

```json
{
  "name": "Oak",
  "images": { "board": "oak.jpg", "black": "black.png", "white": "white.png" },
  "stoneSize": 1.05
}
```

* Pictures are PNG, JPEG or WebP, at most 8 MB and 4096 pixels across. In a theme file outside a `.zip` they can only be
  `data:` URLs (`data:image/png;base64,…`).
* The board's is stretched over the whole board with its coordinates, so a square one suits a square board. The lines,
  star points and coordinates are drawn on it in the colors `board-line` and `board-coord`.
* The stones' are square, with a transparent background; a shadow in the picture is fine. Both are needed.
* Also give the colors `board` and `board-approx`, near those of the picture: what is written on the board covers the
  lines under it with them.

### Sounds

A theme with sounds is a `.zip` too, of the theme file and the sounds it names:

```json
{
  "name": "Rain",
  "sounds": {
    "stone": ["drop1.wav", "drop2.wav"],
    "capture": "splash.mp3",
    "mistake": []
  }
}
```

* `sounds` has a list of sounds for each of these, and one of them, at random, is played:
  * `stone`: a move is played;
  * `capture`: a move captures stones;
  * `mistake`: your move lost many points (Play mode);
  * `countdown`: the last seconds of a byo-yomi period;
  * `minimumTime`: the minimum time to use for a move in byo-yomi has passed.
* A sound is a WAV, MP3 or Ogg file of at most 2 MB, in the `.zip` (a theme file outside a `.zip` can only have
  `data:audio/…;base64,…` URLs). It can also be the name of one of the app's own: `stone1.wav` to `stone5.wav`,
  `capturing.wav`, `boing.wav` and `countdownbeep.wav`.
* An empty list is silence. What the theme does not name keeps the app's sound.
* As the app's, `countdown` and `minimumTime` are played only when *count down sound* is on in the clock settings
  (<kbd>F5</kbd>). Ogg may not play on macOS.

### Font

```json
{ "name": "Ink", "font": "Brush.otf" }
```

* `font` is a TrueType, OpenType, WOFF or WOFF2 file of at most 20 MB, in the theme's `.zip` (a theme file outside a
  `.zip` can only have a `data:font/…;base64,…` URL). A collection of fonts (`.ttc`) cannot be used.
* It is the font of all the text while the theme is chosen. The app's own fonts stay behind it, for the characters it
  does not have: a Latin font still shows Chinese, Japanese and Korean.
* The whole theme file, with its font, is kept in the app's data, and the themes folder reads files of at most 32 MB.
  A font with all the Chinese, Japanese or Korean characters can be too large; a subset of it, with the characters you
  need, is not.
* On the web version the imported themes are kept in the browser, which keeps about 5 MB.

### Keyboard shortcuts

```json
{ "name": "Left hand", "shortcuts": { "undo": ["ArrowLeft", "A"], "redo": "D", "extra": "Mod+E" } }
```

* `shortcuts` gives actions, by their ids below, a key or a list of keys, written as in *Keyboard Shortcuts* (in the ☰
  menu): modifiers, then the key, joined by `+`. `Mod` is Ctrl, or ⌘ on macOS; the others are `Alt` and `Shift`.
  Letters and digits are written as on the key (`A`, `7`), and other keys by their names: `ArrowLeft`, `Enter`,
  `Escape`, `Space`, `F2`, `PageUp`, `` ` ``. An empty list leaves an action without keys.
* While the theme is chosen, its keys replace the defaults of those actions, and an action that had one of them by
  default loses it. Keys you change in *Keyboard Shortcuts* win over the theme's, and ↺ there goes back to the theme's.

| Id | Action | Default keys |
| --- | --- | --- |
| `new-game` | New Game/Change Rules | `Mod+N` |
| `new-tab` | New tab | `Mod+T` |
| `close-tab` | Close tab | `Mod+W` |
| `batch` | Analyze games | — |
| `progress` | Progress | — |
| `deck` | Mistake deck | — |
| `review` | Review the mistake deck | — |
| `next-tab` | Next tab | `Mod+Tab`, `Mod+PageDown` |
| `previous-tab` | Previous tab | `Mod+Shift+Tab`, `Mod+PageUp` |
| `load` | Load Game | `Mod+L` |
| `merge` | Merge a Game into This One… | — |
| `save` | Save Game | `Mod+S` |
| `save-as` | Save Game As... | `Mod+D` |
| `copy-sgf` | Copy SGF | `Mod+C` |
| `save-picture` | Save the Board as a Picture… | — |
| `copy-picture` | Copy the Board as a Picture | — |
| `paste-sgf` | Paste SGF / link | `Mod+V` |
| `import-url` | Open Game from Link… | `Mod+Shift+V` |
| `settings` | General & Engine Settings | `F8` |
| `ai-settings` | AI Settings | `F7` |
| `timer-settings` | Timer Settings | `F5` |
| `shortcuts` | Keyboard Shortcuts | `Mod+/` |
| `undo` | Previous move | `ArrowLeft`, `Z` |
| `redo` | Next move | `ArrowRight`, `X` |
| `undo-10` | 10 moves back | `Shift+ArrowLeft`, `Shift+Z` |
| `redo-10` | 10 moves forward | `Shift+ArrowRight`, `Shift+X` |
| `start` | Go to the start | `Home`, `Mod+ArrowLeft` |
| `end` | Go to the end | `End`, `Mod+ArrowRight` |
| `branch-up` | Branch above | `ArrowUp` |
| `branch-down` | Branch below | `ArrowDown` |
| `branch-point` | Back to the branching point | `B` |
| `main-branch-point` | Back to the main branch | `Shift+B` |
| `replay` | Replay the moves | `Shift+Space` |
| `go-to-move` | Go to move… | `Mod+G` |
| `find` | Find in Comments… | `Mod+F` |
| `next-mistake` | Next mistake | `N` |
| `previous-mistake` | Previous mistake | `Shift+N` |
| `ponder` | Toggle continuous analysis | `Space` |
| `stop-analysis` | Stop analysis | `Escape` |
| `extra` | Deeper analysis | `A` |
| `equalize` | Equalize visits of potential moves | `S` |
| `sweep` | Fast analysis of all moves | `D` |
| `alternatives` | Find alternative moves | `F` |
| `reset-analysis` | Reset analysis | `H` |
| `region` | Set region of interest | `G` |
| `reanalyze` | Deeper full game analysis | `F2` |
| `report` | Performance Report | `F3` |
| `ai-move` | Force AI Move | `Enter` |
| `play-to-end` | Fast playout to game end | `L` |
| `pv-shorter` | Show fewer moves of the variation | `,` |
| `pv-longer` | Show more moves of the variation | `.` |
| `tsumego-frame` | Tsumego Frame | `F10` |
| `mode` | Switch between Play and Analysis | `O` |
| `show-children` | Next Moves | `Q` |
| `eval` | Show Dots | `W` |
| `hints` | Top Moves | `E` |
| `policy` | Policy Moves | `R` |
| `ownership` | Expected Territory | `T` |
| `human` | Human Moves | `Y` |
| `move-numbers` | Show move numbers on the board | `M` |
| `coordinates` | Show coordinates | `K` |
| `rotate` | Rotate Board | `V` |
| `focus` | Focus mode | `` ` ``, `F12` |
| `fullscreen` | Full Screen | `F11` |
| `pause-timer` | Pause the clock | `Pause` |
| `pass` | Pass | `P` |
| `delete-node` | Delete Node | `Mod+Delete`, `Mod+Backspace` |
| `main-branch` | Make Main Branch | `PageUp` |
| `collapse` | Expand/Collapse | `C` |
| `insert` | Insert moves | `I` |
| `setup` | Edit Position | `U` |

## KaTrain's themes

Import one of [KaTrain's themes](https://github.com/sanderland/katrain/blob/main/THEMES.md) as it is: the `.zip`, or
the `theme….json` by itself when only its colors matter. These of KaTrain's variables have a counterpart here:

| KaTrain | Here |
| --- | --- |
| `BOARD_TEXTURE`, `STONE_TEXTURE`, or `board.png`, `B_stone.png` and `W_stone.png` in the `.zip` | `images` |
| `STONE_SIZE` | `stoneSize` (twice the value) |
| `TERRITORY_DISPLAY`, `STONE_MARKS` | `territory`, `stoneMarks` |
| `EVAL_COLORS` (`theme:normal`) | `eval` |
| `STONE_SOUNDS`, `CAPTURING_SOUND`, `MISTAKE_SOUNDS`, `COUNTDOWN_SOUND`, `MINIMUM_TIME_PASSED_SOUND`, or a sound in the `.zip` with the name of one of KaTrain's (`stone1.wav`, `capturing.wav`, …) | `sounds` |
| `DEFAULT_FONT` (KaTrain's own, `NotoSansCJKsc-Regular.otf`, needs nothing) | `font` |
| The `KEY_` variables, with KaTrain's Ctrl for opening, saving, copying, pasting, deleting a move and resetting the analysis, and Shift and Ctrl with its navigation keys (10 moves; the start or the end). Those equal to KaTrain's defaults change nothing, so Katraineo's own (such as <kbd>O</kbd> for Play and Analysis) stay. | `shortcuts` |
| `BACKGROUND_COLOR`, `BOX_BACKGROUND_COLOR`, `LIGHTER_BACKGROUND_COLOR`, `TEXT_COLOR`, `PLAY_ANALYZE_TAB_COLOR`, `PAUSE_ACTIVE_COLOR`, `SCORE_COLOR`, `WINRATE_COLOR`, `POINTLOSS_COLOR`, `APPROX_BOARD_COLOR`, `LINE_COLOR`, `MOVE_TREE_LINE` | `colors` |

The rest, such as its font sizes and `KEY_TEACHER_POPUP`, `KEY_CONTRIBUTE_POPUP`, `KEY_SUBMIT_POPUP`,
`KEY_PAUSE_CONTRIBUTE` and `KEY_STOP_CONTRIBUTING`, is left out.

## When something is wrong

A file that is not a JSON object is left out. In one that is, what Katraineo does not understand (an unknown key or
color name, a value that is not a color, an `eval` list without six colors, a file that is not a picture) is left out
and the rest applies. Either way the *KataGo log* (in the ☰ menu) says what and why, as lines that start with `Theme` and the file's name.
