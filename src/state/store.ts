// Application state and controller logic (the TypeScript counterpart of katrain/__main__.py's message loop).
// The state is a zustand store (appState.ts); the controller is split by domain, and this module gathers it all for
// the UI and the tests:
//
//   appState.ts     the store and its types, logging, the status bar, refresh()
//   engineState.ts  starting and restarting KataGo, what a Game needs from the app
//   configState.ts  changing and saving the config, player types, recent files
//   uiState.ts      dialogs, the mode tab, coordinates, selecting a region of interest
//   files.ts        new games, loading, saving, the clipboard, unsaved changes and autosave
//   moves.ts        playing, navigating, editing the move tree, notes, insert mode
//   analysis.ts     extra analysis, pondering, PVs, self-play, set up position, tsumego frame
//   setup.ts        the position editor: setup stones, the player to move, markup
//   trainer.ts      what runs after every change: teaching undos, AI moves, pondering
//   timer.ts        the game clock
//   watch.ts        watching a folder for new game records
//   tabs.ts         the open games, each in a tab
//   library.ts      analyzing a folder of games, and the library of analyzed games
//   human.ts        comparing moves with what players of a rank would play
//   updates.ts      updates of the app
//   lifecycle.ts    starting the app

export {
  useStore,
  refresh,
  setStatus,
  type DialogKind,
  type FocusMode,
  type GameTab,
  type LogEntry,
  type SetupTool,
  type State,
  type Status,
  type TimerState,
  type UpdateState,
} from "./appState";
export { clearStatus, getEngine, restartEngine } from "./engineState";
export { clearRecentFiles, setPlayer, toggleControl, updateConfig } from "./configState";
export {
  cycleFocusMode,
  toggleFullscreen,
  finishRegionSelect,
  openDialog,
  requestCloseDialog,
  setDialogCloseGuard,
  setFocusMode,
  setMode,
  setRegionOfInterest,
  startRegionSelect,
  rotateBoard,
  toggleCoordinates,
} from "./uiState";
export {
  copySgf,
  discardAutosave,
  flushAutosave,
  guardUnsaved,
  importUrl,
  loadGame,
  loadGameFromString,
  mergeGameFile,
  newGame,
  openGamePath,
  pasteSgf,
  recoverAutosave,
  requestFileDrop,
  requestNewGame,
  requestOpenGamePath,
  requestWindowClose,
  resolveUnsaved,
  saveGame,
  shareGame,
} from "./files";
export {
  SETUP_TOOLS,
  editAt,
  editsInPlace,
  finishSetup,
  setSetupTool,
  startSetup,
  togglePlayerToMove,
  toggleSetup,
} from "./setup";
export {
  editTree,
  findMistake,
  goTo,
  goToMove,
  nodeAtMove,
  playAt,
  redo,
  resign,
  setNote,
  switchBranch,
  toggleInsertMode,
  undo,
  type TreeEdit,
} from "./moves";
export {
  addPvToTree,
  analyzeExtra,
  requestSetupPosition,
  resetAnalysis,
  selfplayToEnd,
  setupPosition,
  togglePondering,
  tsumegoFrame,
} from "./analysis";
export { aiMoveNow } from "./trainer";
export { startReplay, stopReplay, toggleReplay } from "./replay";
export { resetTimer, tickTimer, toggleTimerPaused, updateTimerSettings } from "./timer";
export { checkForUpdates, installUpdate } from "./updates";
export { dismissWatchedFile, openWatchedFile } from "./watch";
export { hasHumanModel, humanPolicy, setHumanRank, setInfoTab } from "./human";
export {
  cancelBatch,
  clearBatch,
  exportProgressCsv,
  forgetLibraryGame,
  loadLibrary,
  openLibraryGame,
  setMyNames,
  setOgsAccounts,
  startBatch,
} from "./library";
export {
  addGameMistakes,
  backToPosition,
  gameMistakes,
  giveUp,
  importProblems,
  loadDeck,
  nextCard,
  openCardGame,
  removeCard,
  resetCardSchedule,
  setDeckSettings,
  startReview,
} from "./deck";
export { quizHidesAnalysis, quizOf, type Quiz } from "./quiz";
export { aiLocked, analysisHiddenBy, gameIsOver, hiddenMessage } from "./lockAi";
export { answerGuess, guessSession, scoreGuessOf, type ScoreGuess } from "./scoreGuess";
export { cancelRankEstimate, estimateRanks, rankRunOf, type RankRun } from "./rank";
export { MAX_TABS, cycleTab, newTab, requestCloseActiveTab, requestCloseTab, switchTab, tabTitle } from "./tabs";
export { init } from "./lifecycle";
export {
  canContribute,
  finishContributing,
  forgetPassword,
  passwordSaved,
  startContributing,
  stopContributing,
  togglePause,
  watchGames,
} from "./contribute";
