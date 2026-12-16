"use strict";
const TickMs = 200;
const TaskErrorsBeforeRestart = 5;
function compareTasks(a, b) {
  if (a.priority !== b.priority) {
    return a.priority - b.priority;
  }
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}
class TsumTaskController {
  tasks;
  isRunning;
  interval;
  runningTask;
  constructor() {
    this.tasks = {};
    this.isRunning = false;
    this.interval = TickMs;
    this.runningTask = "";
  }
  dueTasks(now) {
    const due = [];
    for (const name in this.tasks) {
      const task = this.tasks[name];
      if (now - task.lastRunTime >= task.interval) {
        due.push(task);
      }
    }
    due.sort(compareTasks);
    return due;
  }
  tick() {
    const due = this.dueTasks(Date.now());
    if (due.length === 0) {
      return "";
    }
    const task = due[0];
    this.runningTask = task.name;
    let again = false;
    try {
      again = task.run() === true;
      task.errors = 0;
    } catch (e) {
      task.errors++;
      logError("task.threw", "Task threw", {
        task: task.name,
        errorCount: task.errors,
        errorText: "" + e,
      });
      if (task.errors >= TaskErrorsBeforeRestart) {
        logWarn(
          "task.watchdogRestart",
          "Consecutive task errors; restarting the Tsum app",
          { task: task.name, errorCount: task.errors },
        );
        try {
          ts.taskTsumAppRestart();
        } catch (e2) {
          logError(
            "task.watchdogRestartFailed",
            "Restarting the Tsum app failed",
            { errorText: "" + e2 },
          );
        }
        task.errors = 0;
      }
    }
    this.runningTask = "";
    task.lastRunTime = Date.now() - (again ? task.interval : 0);
    task.runTimes--;
    if (task.runTimes === 0) {
      delete this.tasks[task.name];
    }
    return task.name;
  }
  loop() {
    logInfo("task.loopStart", "Task loop started", {
      intervalMs: this.interval,
    });
    while (this.isRunning) {
      this.tick();
      sleep(this.interval);
    }
    this.isRunning = false;
    logInfo("task.loopStop", "Task loop stopped");
  }
  newTaskObject(name, run, interval, runTimes, priority) {
    return {
      name,
      run,
      interval: interval || 1e3,
      runTimes: runTimes || 0,
      priority,
      lastRunTime: 0,
      errors: 0,
      status: 0,
    };
  }
  newTask(name, run, interval, runTimes, runOnce, priority) {
    if (typeof run !== "function") {
      logError("task.notAFunction", "Task body is not a function", {
        task: name,
      });
      return undefined;
    }
    const task = this.newTaskObject(
      name,
      run,
      interval,
      runTimes,
      priority || 0,
    );
    for (const other in this.tasks) {
      if (other !== name && this.tasks[other].priority === task.priority) {
        throw new Error(
          "Task " +
            name +
            " and task " +
            other +
            " share priority " +
            task.priority,
        );
      }
    }
    if (runOnce === true) {
      task.lastRunTime = Date.now();
    }
    this.tasks[name] = task;
    return task;
  }
  register(spec, run) {
    return this.newTask(
      spec.name,
      run,
      spec.intervalMs,
      0,
      !spec.dueAtStart,
      spec.priority,
    );
  }
  removeTask(name) {
    delete this.tasks[name];
  }
  removeAllTasks() {
    for (const key in this.tasks) {
      delete this.tasks[key];
    }
  }
  start() {
    if (!this.isRunning) {
      this.isRunning = true;
      this.loop();
    }
  }
  stop() {
    if (this.isRunning) {
      this.isRunning = false;
      logInfo("task.loopStopping", "Waiting for the task loop to hand back");
    }
  }
}
function runTaskTable(settings) {
  const on = function (key) {
    return settings[key] === true;
  };
  const num = function (key) {
    const value = settings[key];
    if (typeof value === "number") {
      return value;
    }
    return typeof value === "string" ? +value || 0 : 0;
  };
  const minutes = 60 * 1e3;
  const hours = 60 * minutes;
  const jobs = [];
  if (on("walkthrough")) {
    jobs.push({
      name: "taskWalkthrough",
      priority: 90,
      intervalMs: 1e3,
      dueAtStart: true,
    });
    return jobs;
  }
  if (on("tsumListOnly")) {
    return jobs;
  }
  if (on("receiveHeartsOneByOne")) {
    jobs.push({
      name: "receiveOneItem",
      priority: 40,
      intervalMs: num("mailMinWait") * minutes,
      dueAtStart: true,
    });
  }
  if (on("receiveAllHearts")) {
    jobs.push({
      name: "receiveItems",
      priority: 41,
      intervalMs: num("receiveAllHeartsMinWait") * minutes,
      dueAtStart: true,
    });
  }
  if (on("sendHeartsAuto")) {
    jobs.push({
      name: "sendHearts",
      priority: 42,
      intervalMs: num("sendHeartsMinWait") * minutes,
      dueAtStart: true,
    });
  }
  if (on("autoLaunchApp") && num("tsumAppRestartFrequency") > 0) {
    jobs.push({
      name: "taskTsumAppRestart",
      priority: 20,
      intervalMs: num("tsumAppRestartFrequency") * hours,
      dueAtStart: false,
    });
  }
  if (on("clickAssist")) {
    jobs.push({
      name: "taskClickAssist",
      priority: 90,
      intervalMs: 3e3,
      dueAtStart: true,
    });
  } else if (on("autoPlayGame")) {
    if (num("unlockLevelHoursWait") > 0) {
      jobs.push({
        name: "autoUnlockLevel",
        priority: 30,
        intervalMs: num("unlockLevelHoursWait") * hours,
        dueAtStart: !on("unlockLevelsFirst"),
      });
    }
    if (num("buyBoxHoursWait") > 0) {
      jobs.push({
        name: "buyBoxes",
        priority: 31,
        intervalMs: num("buyBoxHoursWait") * hours,
        dueAtStart: !on("buyBoxesFirst"),
      });
    }
    jobs.push({
      name: "taskPlayGameQuick",
      priority: 90,
      intervalMs: 3e3,
      dueAtStart: true,
    });
  }
  return jobs;
}
var ts;
var gTaskController;
function channelDiff(a, b) {
  return Math.abs(a - b);
}
function isSameColor(c1, c2, diff) {
  if (diff === undefined) {
    diff = 20;
  }
  return (
    channelDiff(c1.r, c2.r) <= diff &&
    channelDiff(c1.g, c2.g) <= diff &&
    channelDiff(c1.b, c2.b) <= diff
  );
}
function absColor(c1, c2) {
  return (
    channelDiff(c1.r, c2.r) + channelDiff(c1.g, c2.g) + channelDiff(c1.b, c2.b)
  );
}
var ScriptVersion = "4.0b1";
var Config = {
  recordDir: "tsum_record",
  tsumWidth: 25,
  screenResize: 200,
  colors: [
    [255, 0, 0],
    [0, 255, 0],
    [0, 0, 255],
    [0, 255, 255],
    [255, 0, 255],
  ],
  linkReach: 1.9,
  maxChain: 3,
  boardScale: 1,
  debugLogs: false,
  reportTrailFrames: 8,
  pageMinMargin: 0,
  pageShiftTolerance: false,
};
var PlayAreaTopY = 465;
var GameBubbleConfig = {
  minRadius: 14,
  maxRadius: 22,
  minDist: 30,
  param1: 20,
  param2: 26,
  holdAfterSkillMs: 2e3,
  blastReach: 1,
  minTsumsInBlast: 3,
  minAgeMs: 1e3,
  unripeReleaseMs: 3e3,
  matchRadius: 20,
  sightingMemoryMs: 1500,
  quickSweepLineMs: 0,
  minChainForPop: 4,
  maxTapsMidChain: 6,
  maxTapsAsap: 12,
  tapDuring: 10,
};
var MyTsumPortrait = {
  library: "tsums.dat",
  magic: "gap-tsum-portraits",
  format: "v2",
  icon: { from: { x: 832, y: 1584 }, to: { x: 972, y: 1724 } },
  grid: 16,
  maskBottom: 0.1875,
  maskRadius: 0.46,
  minScore: 0.85,
  minMargin: 0.04,
};
var MyTsumBoard = {
  tag: "chroma1",
  width: 31,
  background: { b: 90, g: 49, r: 18 },
  maxDistance: 80,
};
var Button = {
  gameBubblesFrom: { x: 100, y: 632 },
  gameBubblesTo: { x: 1e3, y: 1532 },
  gameQuestionCancel: { x: 400, y: 1352 },
  gameQuestionCancel2: { x: 400, y: 1072 },
  gameStop: { x: 440, y: 1072 },
  gameSkill1: { x: 160, y: 1702 },
  gameSkill2: { x: 95, y: 1702 },
  fan: { x: 985, y: 1652, color: { a: 0, b: 6, g: 180, r: 232 } },
  outGameItems: [
    { x: 205, y: 889 },
    { x: 435, y: 893 },
    { x: 651, y: 889 },
    { x: 871, y: 893 },
    { x: 201, y: 1167 },
    { x: 424, y: 1170 },
    { x: 610, y: 1175 },
  ],
  outStart: { x: 500, y: 1592, color: { a: 0, b: 129, g: 111, r: 236 } },
  outClose: { x: 500, y: 1592, color: { a: 0, b: 7, g: 180, r: 236 } },
  outReceive: { x: 910, y: 422 },
  outReceiveAll: { x: 800, y: 1422 },
  outReceiveOk: { x: 835, y: 1092, color: { a: 0, b: 6, g: 175, r: 236 } },
  outReceiveAllHeartsDisabledJP: {
    x: 679,
    y: 880,
    color: { a: 0, b: 214, g: 129, r: 41 },
  },
  outReceiveAllRubiesEnabledJP: {
    x: 261,
    y: 705,
    color: { a: 0, b: 33, g: 178, r: 247 },
  },
  outReceiveAllOkJP: { x: 835, y: 1258, color: { a: 0, b: 6, g: 175, r: 236 } },
  outReceiveItemSetOk: {
    x: 830,
    y: 1260,
    color: { a: 0, b: 8, g: 176, r: 238 },
  },
  outReceiveClose: { x: 530, y: 1372 },
  outReceiveOneBase: { y: 569 },
  outReceiveOne: {
    x: 840,
    color: { a: 0, b: 30, g: 181, r: 235 },
    color2: { a: 0, b: 119, g: 74, r: 40 },
  },
  outReceiveOneRubyBase: { y: 651 },
  outReceiveOneRuby: { x: 295, color: { r: 224, g: 93, b: 101 } },
  outReceiveOneAdBase: { y: 672 },
  outReceiveOneAd: { x: 290, color: { r: 90, g: 57, b: 25 } },
  outReceiveOneMedalBase: { y: 645 },
  outReceiveOneMedal: { x: 287, color: { r: 231, g: 247, b: 255 } },
  outReceiveTimeout: {
    x: 600,
    y: 1092,
    color: { a: 0, b: 11, g: 171, r: 235 },
  },
  outFriendScoreFrom: { x: 550, y: 935, color: { a: 0, b: 140, g: 93, r: 55 } },
  outFriendScoreTo: { x: 760, y: 935 },
  outHomePage: { x: 60, y: 1e3 },
  skillLuke1: { x: 1e3, y: 1372 },
  skillLuke2: { x: 830, y: 1402 },
  skillLuke3: { x: 670, y: 1447 },
  skillLuke4: { x: 960, y: 1232 },
  skillCptLy1: { x: 670, y: 1050 },
  skillCptLy2: { x: 310, y: 1050 },
  skillCptLy3: { x: 540, y: 419 },
  outTsumSortOrder: { x: 906, y: 907 },
};
var MailList = {
  rowPitch: 202,
  buttonCentreDy: 29,
  buttonColumn: { x: 780, fromY: 500, toY: 1340, step: 4 },
  minButtonRun: 50,
  scroll: { x: 550, path: [1300, 1130, 965, 795], settleMs: 900 },
  sample: {
    xs: [340, 550, 760],
    fromY: 540,
    toY: 1310,
    step: 40,
    threshold: 40,
    minMoved: 10,
  },
  maxScrolls: 6,
};
var ScorePageButtons = [
  { x: 415, y: 1582, r: 247, g: 190, b: 8, match: true, threshold: 80 },
  { x: 410, y: 1726, r: 231, g: 121, b: 8, match: true, threshold: 80 },
];
var ScorePageClose = { x: 420, y: 1650 };
var ScorePagePlay = [
  { x: 900, y: 1580, r: 255, g: 157, b: 16, match: true, threshold: 80 },
  { x: 900, y: 1700, r: 255, g: 109, b: 8, match: true, threshold: 80 },
];
var ScorePageMedalRow = [
  { x: 356, y: 1026, r: 251, g: 248, b: 253, match: true, threshold: 80 },
  { x: 344, y: 1042, r: 171, g: 240, b: 255, match: true, threshold: 80 },
];
var GamePlayingHudProbes = [
  { x: 901, y: 197, r: 255, g: 219, b: 0, match: true, threshold: 80 },
  { x: 918, y: 1636, r: 247, g: 191, b: 0, match: true, threshold: 46 },
  { x: 856, y: 266, r: 247, g: 190, b: 0, match: true, threshold: 80 },
  { x: 979, y: 255, r: 247, g: 199, b: 0, match: true, threshold: 80 },
  { x: 918, y: 1567, r: 255, g: 219, b: 0, match: true, threshold: 40 },
  { x: 916, y: 1707, r: 231, g: 120, b: 8, match: true, threshold: 40 },
];
var FeverProbes = [
  { x: 648, y: 1634, r: 255, g: 255, b: 255, match: true, threshold: 100 },
  { x: 462, y: 1697, r: 255, g: 251, b: 248, match: true, threshold: 100 },
  { x: 300, y: 250, r: 4, g: 48, b: 62, match: true, threshold: 90 },
  { x: 800, y: 250, r: 0, g: 52, b: 62, match: true, threshold: 90 },
];
var FeverBar = {
  y: 1670,
  xStart: 350,
  xEnd: 705,
  band: 3,
  durationMs: 1e4,
  litValue: 150,
  samples: 20,
};
var LevelUpDimmedChrome = [
  { x: 300, y: 250, r: 0, g: 0, b: 0, match: true, threshold: 120 },
  { x: 800, y: 250, r: 0, g: 0, b: 0, match: true, threshold: 120 },
  { x: 540, y: 1600, r: 0, g: 0, b: 0, match: true, threshold: 120 },
  { x: 150, y: 1750, r: 0, g: 0, b: 0, match: true, threshold: 120 },
];
var Page = {
  TodayMissions: {
    name: "TodayMissions",
    colors: [
      { x: 764, y: 445, r: 248, g: 190, b: 15, match: true, threshold: 80 },
      { x: 781, y: 436, r: 165, g: 92, b: 63, match: true, threshold: 80 },
      { x: 823, y: 445, r: 248, g: 249, b: 249, match: true, threshold: 80 },
      { x: 554, y: 444, r: 45, g: 111, b: 142, match: true, threshold: 80 },
      { x: 550, y: 1421, r: 33, g: 196, b: 231, match: true, threshold: 80 },
      { x: 593, y: 1423, r: 240, g: 175, b: 8, match: true, threshold: 80 },
      { x: 176, y: 1658, r: 238, g: 172, b: 8, match: true, threshold: 80 },
      { x: 55, y: 1649, r: 238, g: 172, b: 8, match: true, threshold: 80 },
      { x: 25, y: 1655, r: 8, g: 16, b: 26, match: true, threshold: 80 },
    ],
    back: { x: 176, y: 1662 },
    next: { x: 176, y: 1662 },
  },
  TodayMission: {
    name: "TodayMission",
    colors: [
      { x: 540, y: 1480, r: 238, g: 181, b: 12, match: true, threshold: 80 },
      { x: 975, y: 500, r: 161, g: 224, b: 231, match: true, threshold: 80 },
      { x: 554, y: 1332, r: 24, g: 189, b: 219, match: true, threshold: 80 },
    ],
    back: { x: 558, y: 1473 },
    next: { x: 558, y: 1473 },
  },
  ScorePage: {
    name: "ScorePage",
    variant: "no-medals",
    colors: [
      { x: 356, y: 972, r: 248, g: 247, b: 65, match: true, threshold: 85 },
      { x: 356, y: 1086, r: 249, g: 252, b: 11, match: true, threshold: 80 },
      { x: 359, y: 507, r: 253, g: 250, b: 253, match: true, threshold: 80 },
      { x: 170, y: 1426, r: 247, g: 174, b: 8, match: true, threshold: 80 },
      { x: 900, y: 1200, r: 41, g: 73, b: 121, match: true, threshold: 80 },
    ],
    back: ScorePageClose,
    next: { x: 784, y: 1653 },
  },
  ScorePageMedals: {
    name: "ScorePage",
    variant: "medals",
    colors: ScorePageMedalRow.concat([
      { x: 350, y: 944, r: 255, g: 225, b: 72, match: true, threshold: 80 },
      { x: 356, y: 1112, r: 247, g: 242, b: 22, match: true, threshold: 80 },
      { x: 359, y: 507, r: 253, g: 250, b: 253, match: true, threshold: 80 },
      { x: 170, y: 1426, r: 247, g: 174, b: 8, match: true, threshold: 80 },
      { x: 900, y: 1200, r: 41, g: 73, b: 121, match: true, threshold: 80 },
    ]),
    back: ScorePageClose,
    next: { x: 784, y: 1653 },
  },
  ProfilePageJp: {
    name: "ProfilePage",
    colors: [
      { x: 540, y: 1592, r: 246, g: 135, b: 17, match: true, threshold: 80 },
      { x: 187, y: 1599, r: 240, g: 218, b: 72, match: true, threshold: 80 },
      { x: 799, y: 1653, r: 232, g: 170, b: 7, match: true, threshold: 80 },
      { x: 698, y: 464, r: 244, g: 249, b: 243, match: true, threshold: 80 },
      { x: 34, y: 1004, r: 247, g: 178, b: 8, match: true, threshold: 80 },
      { x: 6, y: 1120, r: 46, g: 135, b: 232, match: true, threshold: 80 },
      { x: 6, y: 1270, r: 44, g: 134, b: 233, match: true, threshold: 80 },
    ],
    back: { x: 31, y: 1126 },
    next: { x: 31, y: 1126 },
    tsums: { x: 900, y: 1653 },
  },
  ProfilePageIntl: {
    name: "ProfilePage",
    colors: [
      { x: 540, y: 1592, r: 246, g: 135, b: 17, match: true, threshold: 80 },
      { x: 187, y: 1599, r: 240, g: 218, b: 72, match: true, threshold: 80 },
      { x: 799, y: 1653, r: 232, g: 170, b: 7, match: true, threshold: 80 },
      { x: 698, y: 464, r: 244, g: 249, b: 243, match: true, threshold: 80 },
      { x: 34, y: 1004, r: 247, g: 178, b: 8, match: true, threshold: 80 },
      { x: 6, y: 1120, r: 46, g: 135, b: 232, match: true, threshold: 80 },
      { x: 6, y: 1270, r: 52, g: 98, b: 143, match: true, threshold: 80 },
    ],
    back: { x: 31, y: 1126 },
    next: { x: 31, y: 1126 },
    tsums: { x: 900, y: 1653 },
  },
  SquarePage: {
    name: "SquarePage",
    colors: [
      { x: 540, y: 1592, r: 246, g: 135, b: 17, match: true, threshold: 80 },
      { x: 187, y: 1599, r: 240, g: 218, b: 72, match: true, threshold: 80 },
      { x: 799, y: 1653, r: 232, g: 170, b: 7, match: true, threshold: 80 },
      { x: 18, y: 994, r: 46, g: 135, b: 234, match: true, threshold: 80 },
      { x: 16, y: 1120, r: 46, g: 135, b: 232, match: true, threshold: 80 },
      { x: 34, y: 1270, r: 247, g: 175, b: 8, match: true, threshold: 80 },
    ],
    back: { x: 31, y: 1126 },
    next: { x: 31, y: 1126 },
    home: Button.outHomePage,
  },
  FriendPage: {
    name: "FriendPage",
    colors: [
      { x: 540, y: 1592, r: 246, g: 135, b: 17, match: true, threshold: 80 },
      { x: 187, y: 1599, r: 240, g: 218, b: 72, match: true, threshold: 80 },
      { x: 799, y: 1653, r: 232, g: 170, b: 7, match: true, threshold: 80 },
      { x: 698, y: 464, r: 244, g: 249, b: 243, match: true, threshold: 80 },
      { x: 960, y: 430, r: 24, g: 192, b: 231, match: true, threshold: 80 },
      { x: 20, y: 1124, r: 243, g: 172, b: 8, match: true, threshold: 80 },
    ],
    back: { x: 547, y: 1653 },
    next: { x: 547, y: 1653 },
    tsums: { x: 900, y: 1653 },
    mail: { x: 910, y: 422 },
    home: Button.outHomePage,
  },
  FriendPage2: {
    name: "FriendPage",
    colors: [
      { x: 540, y: 1649, r: 175, g: 188, b: 197, match: true, threshold: 80 },
      { x: 187, y: 1599, r: 240, g: 218, b: 72, match: true, threshold: 80 },
      { x: 799, y: 1653, r: 232, g: 170, b: 7, match: true, threshold: 80 },
      { x: 698, y: 464, r: 244, g: 249, b: 243, match: true, threshold: 80 },
      { x: 960, y: 430, r: 24, g: 192, b: 231, match: true, threshold: 80 },
      { x: 20, y: 1124, r: 243, g: 172, b: 8, match: true, threshold: 80 },
    ],
    back: { x: 547, y: 1653 },
    next: { x: 547, y: 1653 },
    tsums: { x: 900, y: 1653 },
    mail: { x: 910, y: 422 },
    home: Button.outHomePage,
  },
  FriendPage3: {
    name: "FriendPage",
    colors: [
      { x: 540, y: 1649, r: 203, g: 192, b: 237, match: true, threshold: 80 },
      { x: 187, y: 1599, r: 240, g: 218, b: 72, match: true, threshold: 80 },
      { x: 799, y: 1653, r: 232, g: 170, b: 7, match: true, threshold: 80 },
      { x: 698, y: 464, r: 244, g: 249, b: 243, match: true, threshold: 80 },
      { x: 960, y: 430, r: 24, g: 192, b: 231, match: true, threshold: 80 },
      { x: 20, y: 1124, r: 243, g: 172, b: 8, match: true, threshold: 80 },
    ],
    back: { x: 547, y: 1653 },
    next: { x: 547, y: 1653 },
    tsums: { x: 900, y: 1653 },
    mail: { x: 910, y: 422 },
    home: Button.outHomePage,
  },
  FriendPage4: {
    name: "FriendPage",
    colors: [
      { x: 540, y: 1649, r: 79, g: 89, b: 94, match: true, threshold: 80 },
      { x: 187, y: 1599, r: 240, g: 218, b: 72, match: true, threshold: 80 },
      { x: 799, y: 1653, r: 232, g: 170, b: 7, match: true, threshold: 80 },
      { x: 698, y: 464, r: 244, g: 249, b: 243, match: true, threshold: 80 },
      { x: 960, y: 430, r: 24, g: 192, b: 231, match: true, threshold: 80 },
      { x: 20, y: 1124, r: 243, g: 172, b: 8, match: true, threshold: 80 },
    ],
    back: { x: 547, y: 1653 },
    next: { x: 547, y: 1653 },
    tsums: { x: 900, y: 1653 },
    mail: { x: 910, y: 422 },
    home: Button.outHomePage,
  },
  GiftHeart: {
    name: "GiftHeart",
    colors: [
      { x: 216, y: 1084, r: 233, g: 172, b: 6, match: true, threshold: 80 },
      { x: 673, y: 1080, r: 235, g: 174, b: 8, match: true, threshold: 80 },
      { x: 468, y: 803, r: 214, g: 61, b: 143, match: true, threshold: 100 },
      { x: 572, y: 561, r: 30, g: 193, b: 224, match: true, threshold: 80 },
      { x: 583, y: 1195, r: 28, g: 186, b: 221, match: true, threshold: 80 },
    ],
    back: { x: 320, y: 1091 },
    next: { x: 774, y: 1095 },
  },
  HeartSent: {
    name: "HeartSent",
    colors: [
      { x: 300, y: 690, r: 24, g: 195, b: 231, match: true, threshold: 80 },
      { x: 140, y: 720, r: 33, g: 203, b: 239, match: true, threshold: 80 },
      { x: 940, y: 690, r: 41, g: 203, b: 247, match: true, threshold: 80 },
      { x: 300, y: 1050, r: 33, g: 199, b: 239, match: true, threshold: 80 },
      { x: 140, y: 1050, r: 24, g: 186, b: 231, match: true, threshold: 80 },
      { x: 940, y: 1080, r: 41, g: 207, b: 247, match: true, threshold: 80 },
      { x: 540, y: 890, r: 49, g: 85, b: 132, match: true, threshold: 80 },
    ],
    back: { x: 540, y: 890 },
    next: { x: 540, y: 890 },
  },
  MailBox: {
    name: "MailBox",
    colors: [
      { x: 738, y: 414, r: 255, g: 251, b: 255, match: true, threshold: 80 },
      { x: 550, y: 1581, r: 238, g: 187, b: 10, match: true, threshold: 80 },
      { x: 604, y: 1419, r: 234, g: 171, b: 6, match: true, threshold: 80 },
    ],
    back: { x: 561, y: 1653 },
    next: { x: 561, y: 1653 },
  },
  MailBox2: {
    name: "MailBox",
    colors: [
      { x: 738, y: 414, r: 240, g: 245, b: 239, match: true, threshold: 80 },
      { x: 550, y: 1581, r: 238, g: 187, b: 10, match: true, threshold: 80 },
      { x: 619, y: 1426, r: 19, g: 137, b: 175, match: true, threshold: 80 },
    ],
    back: { x: 561, y: 1653 },
    next: { x: 561, y: 1653 },
  },
  ReceiveHeart: {
    name: "ReceiveHeart",
    colors: [
      { x: 208, y: 1080, r: 233, g: 172, b: 6, match: true, threshold: 80 },
      { x: 662, y: 1080, r: 232, g: 171, b: 5, match: true, threshold: 80 },
      { x: 561, y: 554, r: 28, g: 191, b: 222, match: true, threshold: 80 },
      { x: 565, y: 1210, r: 30, g: 195, b: 225, match: true, threshold: 80 },
      { x: 334, y: 817, r: 213, g: 62, b: 143, match: true, threshold: 90 },
      { x: 586, y: 821, r: 248, g: 249, b: 51, match: true, threshold: 100 },
    ],
    back: { x: 774, y: 1095 },
    next: { x: 320, y: 1091 },
  },
  Received: {
    name: "Received",
    colors: [
      { x: 799, y: 716, r: 30, g: 188, b: 223, match: true, threshold: 80 },
      { x: 806, y: 889, r: 45, g: 80, b: 122, match: true, threshold: 80 },
      { x: 799, y: 1048, r: 27, g: 188, b: 217, match: true, threshold: 80 },
    ],
    back: { x: 774, y: 1095 },
    next: { x: 320, y: 1091 },
  },
  Received2: {
    name: "Received",
    colors: [
      { x: 799, y: 716, r: 30, g: 188, b: 223, match: true, threshold: 80 },
      { x: 889, y: 824, r: 40, g: 72, b: 111, match: true, threshold: 80 },
      { x: 799, y: 1048, r: 27, g: 188, b: 217, match: true, threshold: 80 },
    ],
    back: { x: 774, y: 1095 },
    next: { x: 320, y: 1091 },
  },
  StartPage: {
    name: "StartPage",
    colors: [
      { x: 752, y: 471, r: 244, g: 249, b: 243, match: true, threshold: 80 },
      { x: 856, y: 1430, r: 30, g: 193, b: 224, match: true, threshold: 80 },
      { x: 169, y: 1581, r: 239, g: 188, b: 11, match: true, threshold: 80 },
      { x: 547, y: 1581, r: 235, g: 118, b: 134, match: true, threshold: 80 },
      { x: 792, y: 1660, r: 234, g: 171, b: 8, match: true, threshold: 100 },
    ],
    back: { x: 190, y: 1646 },
    next: { x: 558, y: 1635 },
    tsums: { x: 900, y: 1653 },
  },
  StartPage2: {
    name: "StartPage",
    colors: [
      { x: 820, y: 515, r: 245, g: 250, b: 244, match: true, threshold: 80 },
      { x: 954, y: 1426, r: 31, g: 190, b: 220, match: true, threshold: 80 },
      { x: 180, y: 1584, r: 235, g: 182, b: 8, match: true, threshold: 80 },
      { x: 540, y: 1584, r: 238, g: 115, b: 133, match: true, threshold: 80 },
      { x: 1011, y: 1675, r: 229, g: 166, b: 11, match: true, threshold: 100 },
    ],
    back: { x: 190, y: 1646 },
    next: { x: 558, y: 1635 },
  },
  StartPage3: {
    name: "StartPage",
    colors: [
      { x: 400, y: 1672, r: 245, g: 85, b: 115, match: true, threshold: 80 },
      { x: 680, y: 1672, r: 245, g: 85, b: 115, match: true, threshold: 80 },
      { x: 540, y: 1722, r: 235, g: 70, b: 90, match: true, threshold: 80 },
    ],
    back: { x: 190, y: 1646 },
    next: { x: 558, y: 1635 },
  },
  TsumsPage: {
    name: "TsumsPage",
    colors: [
      { x: 27, y: 901, r: 197, g: 243, b: 254, match: true, threshold: 80 },
      { x: 436, y: 902, r: 247, g: 247, b: 247, match: true, threshold: 80 },
      { x: 713, y: 900, r: 247, g: 187, b: 16, match: true, threshold: 80 },
      { x: 1030, y: 900, r: 249, g: 190, b: 19, match: true, threshold: 80 },
    ],
    back: { x: 176, y: 1592 },
    next: { x: 176, y: 1592 },
    store: { x: 910, y: 1592 },
  },
  TsumSortOrder: {
    name: "TsumSortOrder",
    colors: [
      { x: 224, y: 461, r: 33, g: 199, b: 239, match: true, threshold: 80 },
      { x: 734, y: 461, r: 33, g: 199, b: 239, match: true, threshold: 80 },
      { x: 170, y: 521, r: 222, g: 247, b: 255, match: true, threshold: 80 },
      { x: 872, y: 497, r: 239, g: 251, b: 255, match: true, threshold: 80 },
      { x: 540, y: 838, r: 57, g: 97, b: 156, match: true, threshold: 45 },
      { x: 540, y: 1068, r: 57, g: 97, b: 148, match: true, threshold: 45 },
      { x: 760, y: 1185, r: 49, g: 85, b: 140, match: true, threshold: 65 },
      { x: 930, y: 1375, r: 33, g: 199, b: 239, match: true, threshold: 45 },
    ],
    back: { x: 539, y: 1652 },
    next: { x: 539, y: 1652 },
  },
  RaiseLevelCap: {
    name: "RaiseLevelCap",
    targeted: true,
    colors: [
      { x: 440, y: 530, r: 33, g: 199, b: 239, match: true, threshold: 40 },
      { x: 116, y: 659, r: 33, g: 65, b: 107, match: true, threshold: 40 },
      { x: 956, y: 653, r: 33, g: 65, b: 107, match: true, threshold: 40 },
      { x: 368, y: 1049, r: 247, g: 186, b: 8, match: true, threshold: 40 },
      { x: 518, y: 1046, r: 57, g: 97, b: 148, match: true, threshold: 40 },
      { x: 692, y: 1052, r: 247, g: 182, b: 8, match: true, threshold: 40 },
      { x: 782, y: 1187, r: 33, g: 203, b: 239, match: true, threshold: 40 },
    ],
    back: { x: 315, y: 1080 },
    next: { x: 764, y: 1080 },
  },
  LevelCapRaised: {
    name: "LevelCapRaised",
    targeted: true,
    colors: [
      { x: 188, y: 686, r: 33, g: 199, b: 239, match: true, threshold: 40 },
      { x: 878, y: 686, r: 33, g: 199, b: 239, match: true, threshold: 40 },
      { x: 155, y: 836, r: 33, g: 65, b: 107, match: true, threshold: 40 },
      { x: 935, y: 836, r: 33, g: 65, b: 107, match: true, threshold: 40 },
      { x: 269, y: 1031, r: 33, g: 203, b: 239, match: true, threshold: 40 },
      { x: 848, y: 1028, r: 33, g: 203, b: 239, match: true, threshold: 40 },
    ],
    back: { x: 539, y: 959 },
    next: { x: 539, y: 959 },
  },
  TsumTsum2025StorePage: {
    name: "TsumTsumStorePage",
    colors: [
      { x: 30, y: 910, r: 8, g: 52, b: 99, match: true, threshold: 30 },
      { x: 60, y: 910, r: 247, g: 170, b: 8, match: true, threshold: 40 },
      { x: 520, y: 910, r: 237, g: 174, b: 8, match: true, threshold: 30 },
      { x: 545, y: 840, r: 22, g: 65, b: 107, match: true, threshold: 30 },
      { x: 570, y: 910, r: 16, g: 89, b: 173, match: true, threshold: 30 },
      { x: 10, y: 955, r: 37, g: 71, b: 115, match: true, threshold: 30 },
      { x: 170, y: 1490, r: 48, g: 81, b: 130, match: true, threshold: 30 },
      { x: 170, y: 1515, r: 8, g: 164, b: 213, match: true, threshold: 30 },
      { x: 170, y: 1570, r: 255, g: 199, b: 8, match: true, threshold: 30 },
    ],
    back: { x: 190, y: 1650 },
    next: { x: 1e3, y: 690, r: 238, g: 172, b: 8 },
  },
  ConfirmPurchaseBoxPage: {
    name: "ConfirmPurchasePage",
    colors: [
      { x: 208, y: 1070, r: 247, g: 176, b: 8, match: true, threshold: 30 },
      { x: 420, y: 1070, r: 247, g: 176, b: 8, match: true, threshold: 30 },
      { x: 540, y: 1070, r: 54, g: 93, b: 146, match: true, threshold: 30 },
      { x: 650, y: 1070, r: 247, g: 176, b: 8, match: true, threshold: 30 },
      { x: 880, y: 1070, r: 247, g: 176, b: 8, match: true, threshold: 30 },
      { x: 948, y: 1066, r: 33, g: 69, b: 107, match: true, threshold: 30 },
      { x: 805, y: 1265, r: 239, g: 167, b: 8, match: true, threshold: 50 },
    ],
    back: { x: 310, y: 1070 },
    next: { x: 760, y: 1070 },
  },
  Confirm2025PurchaseBoxPage: {
    name: "ConfirmPurchasePage",
    colors: [
      { x: 208, y: 1070, r: 247, g: 186, b: 8, match: true, threshold: 30 },
      { x: 420, y: 1070, r: 247, g: 184, b: 8, match: true, threshold: 30 },
      { x: 540, y: 1070, r: 54, g: 90, b: 141, match: true, threshold: 30 },
      { x: 650, y: 1070, r: 247, g: 190, b: 8, match: true, threshold: 30 },
      { x: 880, y: 1070, r: 247, g: 191, b: 14, match: true, threshold: 30 },
      { x: 948, y: 1066, r: 40, g: 70, b: 113, match: true, threshold: 30 },
      { x: 785, y: 1320, r: 238, g: 171, b: 8, match: true, threshold: 50 },
    ],
    back: { x: 310, y: 1070 },
    next: { x: 760, y: 1070 },
  },
  ConfirmPurchaseCapsulePage: {
    name: "ConfirmPurchasePage",
    colors: [
      { x: 200, y: 1444, r: 247, g: 178, b: 8, match: true, threshold: 30 },
      { x: 426, y: 1444, r: 247, g: 178, b: 8, match: true, threshold: 30 },
      { x: 540, y: 1444, r: 54, g: 93, b: 146, match: true, threshold: 30 },
      { x: 660, y: 1444, r: 247, g: 174, b: 8, match: true, threshold: 30 },
      { x: 860, y: 1444, r: 247, g: 178, b: 8, match: true, threshold: 30 },
      { x: 940, y: 1444, r: 33, g: 65, b: 107, match: true, threshold: 30 },
      { x: 200, y: 560, r: 30, g: 199, b: 236, match: true, threshold: 40 },
      { x: 880, y: 560, r: 33, g: 201, b: 238, match: true, threshold: 40 },
      { x: 120, y: 1600, r: 33, g: 194, b: 234, match: true, threshold: 40 },
      { x: 960, y: 1600, r: 32, g: 194, b: 231, match: true, threshold: 40 },
    ],
    back: { x: 320, y: 1444 },
    next: { x: 766, y: 1444 },
  },
  Confirm2025PurchaseCapsulePage: {
    name: "ConfirmPurchasePage",
    colors: [
      { x: 200, y: 1464, r: 247, g: 178, b: 8, match: true, threshold: 30 },
      { x: 426, y: 1464, r: 247, g: 178, b: 8, match: true, threshold: 30 },
      { x: 540, y: 1464, r: 54, g: 93, b: 146, match: true, threshold: 30 },
      { x: 660, y: 1464, r: 247, g: 174, b: 8, match: true, threshold: 30 },
      { x: 860, y: 1464, r: 247, g: 178, b: 8, match: true, threshold: 30 },
      { x: 940, y: 1464, r: 33, g: 65, b: 107, match: true, threshold: 30 },
      { x: 836, y: 1152, r: 255, g: 255, b: 255, match: true, threshold: 30 },
      { x: 860, y: 1081, r: 255, g: 255, b: 255, match: true, threshold: 30 },
      { x: 860, y: 1152, r: 48, g: 81, b: 127, match: true, threshold: 30 },
    ],
    back: { x: 320, y: 1464 },
    next: { x: 766, y: 1464 },
  },
  TapOpenPageBox: {
    name: "TapOpenPage",
    colors: [
      { x: 641, y: 328, r: 255, g: 255, b: 231, match: true, threshold: 30 },
      { x: 641, y: 243, r: 255, g: 255, b: 247, match: true, threshold: 39 },
      { x: 180, y: 520, r: 247, g: 182, b: 189, match: true, threshold: 34 },
      { x: 899, y: 777, r: 140, g: 121, b: 156, match: true, threshold: 30 },
      { x: 68, y: 1265, r: 33, g: 73, b: 107, match: true, threshold: 30 },
      { x: 964, y: 1265, r: 33, g: 73, b: 115, match: true, threshold: 30 },
      { x: 534, y: 1840, r: 33, g: 190, b: 231, match: true, threshold: 30 },
    ],
    back: { x: 500, y: 1600 },
    next: { x: 500, y: 1600 },
  },
  TapOpenPageCapsule: {
    name: "TapOpenPage",
    colors: [
      { x: 70, y: 560, r: 24, g: 85, b: 132, match: true, threshold: 30 },
      { x: 899, y: 777, r: 137, g: 117, b: 148, match: true, threshold: 30 },
      { x: 68, y: 1265, r: 33, g: 73, b: 107, match: true, threshold: 30 },
      { x: 964, y: 1265, r: 33, g: 73, b: 115, match: true, threshold: 30 },
      { x: 405, y: 1397, r: 255, g: 255, b: 255, match: true, threshold: 30 },
      { x: 546, y: 1429, r: 255, g: 255, b: 255, match: true, threshold: 30 },
      { x: 664, y: 1407, r: 255, g: 255, b: 255, match: true, threshold: 30 },
      { x: 709, y: 1381, r: 255, g: 255, b: 255, match: true, threshold: 40 },
    ],
    back: { x: 500, y: 1600 },
    next: { x: 500, y: 1600 },
  },
  TapOpenPageCapsuleDeprecated: {
    name: "TapOpenPageDeprecated",
    colors: [
      { x: 620, y: 328, r: 205, g: 13, b: 34, match: true, threshold: 40 },
      { x: 641, y: 243, r: 146, g: 0, b: 0, match: true, threshold: 40 },
      { x: 70, y: 560, r: 24, g: 85, b: 132, match: true, threshold: 30 },
      { x: 899, y: 777, r: 137, g: 117, b: 148, match: true, threshold: 30 },
      { x: 68, y: 1265, r: 33, g: 73, b: 107, match: true, threshold: 30 },
      { x: 964, y: 1265, r: 33, g: 73, b: 115, match: true, threshold: 30 },
      { x: 534, y: 1840, r: 33, g: 190, b: 231, match: true, threshold: 30 },
    ],
    back: { x: 500, y: 1600 },
    next: { x: 500, y: 1600 },
  },
  BoxPurchasedPage: {
    name: "BoxPurchasedPage",
    colors: [
      { x: 156, y: 1077, r: 33, g: 195, b: 231, match: true, threshold: 30 },
      { x: 48, y: 998, r: 24, g: 52, b: 82, match: true, threshold: 30 },
      { x: 131, y: 1134, r: 33, g: 65, b: 107, match: true, threshold: 30 },
      { x: 928, y: 1077, r: 33, g: 203, b: 239, match: true, threshold: 30 },
      { x: 923, y: 1183, r: 33, g: 65, b: 107, match: true, threshold: 30 },
      { x: 904, y: 1396, r: 33, g: 199, b: 239, match: true, threshold: 30 },
      { x: 389, y: 1634, r: 247, g: 174, b: 8, match: true, threshold: 30 },
      { x: 279, y: 1627, r: 41, g: 77, b: 115, match: true, threshold: 34 },
      { x: 525, y: 1823, r: 24, g: 158, b: 189, match: true, threshold: 40 },
    ],
    back: { x: 550, y: 1630 },
    next: { x: 550, y: 1630 },
  },
  PremiumPlusBoxPurchasedPage: {
    name: "BoxPurchasedPage",
    colors: [
      { x: 156, y: 1077, r: 33, g: 195, b: 231, match: true, threshold: 30 },
      { x: 48, y: 998, r: 33, g: 66, b: 99, match: true, threshold: 30 },
      { x: 131, y: 1137, r: 33, g: 62, b: 101, match: true, threshold: 30 },
      { x: 928, y: 1075, r: 33, g: 203, b: 236, match: true, threshold: 30 },
      { x: 922, y: 1184, r: 33, g: 65, b: 107, match: true, threshold: 30 },
      { x: 904, y: 1396, r: 33, g: 199, b: 239, match: true, threshold: 30 },
      { x: 389, y: 1634, r: 238, g: 174, b: 8, match: true, threshold: 30 },
      { x: 280, y: 1626, r: 63, g: 103, b: 147, match: true, threshold: 40 },
      { x: 525, y: 1823, r: 40, g: 210, b: 247, match: true, threshold: 30 },
    ],
    back: { x: 550, y: 1630 },
    next: { x: 550, y: 1630 },
  },
  BoxPatchPurchasedPage: {
    name: "BoxPurchasedPage",
    variant: "patch",
    colors: [
      { x: 400, y: 1050, r: 32, g: 196, b: 232, match: true, threshold: 50 },
      { x: 700, y: 1050, r: 27, g: 190, b: 226, match: true, threshold: 50 },
      { x: 900, y: 1240, r: 37, g: 68, b: 111, match: true, threshold: 50 },
      { x: 130, y: 1310, r: 33, g: 63, b: 103, match: true, threshold: 50 },
      { x: 300, y: 1410, r: 33, g: 196, b: 232, match: true, threshold: 50 },
      { x: 780, y: 1410, r: 33, g: 197, b: 233, match: true, threshold: 50 },
      { x: 30, y: 1240, r: 0, g: 6, b: 13, match: true, threshold: 50 },
      { x: 1050, y: 1180, r: 0, g: 4, b: 7, match: true, threshold: 50 },
      { x: 180, y: 1640, r: 0, g: 4, b: 7, match: true, threshold: 50 },
      { x: 900, y: 1640, r: 0, g: 4, b: 7, match: true, threshold: 50 },
      { x: 390, y: 1630, r: 240, g: 178, b: 12, match: true, threshold: 50 },
      { x: 690, y: 1630, r: 236, g: 174, b: 6, match: true, threshold: 50 },
      { x: 540, y: 1870, r: 33, g: 197, b: 233, match: true, threshold: 50 },
    ],
    back: { x: 540, y: 1635 },
    next: { x: 540, y: 1635 },
  },
  BoxPurchaseResultPage: {
    name: "BoxPurchaseResult",
    colors: [
      { x: 40, y: 1470, r: 8, g: 16, b: 24, match: true, threshold: 50 },
      { x: 1040, y: 1470, r: 8, g: 16, b: 24, match: true, threshold: 50 },
      { x: 300, y: 420, r: 247, g: 251, b: 255, match: true, threshold: 50 },
      { x: 600, y: 420, r: 255, g: 255, b: 255, match: true, threshold: 50 },
      { x: 800, y: 420, r: 255, g: 251, b: 255, match: true, threshold: 50 },
      { x: 300, y: 1470, r: 33, g: 203, b: 239, match: true, threshold: 50 },
      { x: 700, y: 1470, r: 33, g: 203, b: 239, match: true, threshold: 50 },
      { x: 110, y: 900, r: 33, g: 65, b: 107, match: true, threshold: 50 },
      { x: 970, y: 900, r: 33, g: 65, b: 107, match: true, threshold: 50 },
      { x: 540, y: 1595, r: 247, g: 182, b: 8, match: true, threshold: 50 },
    ],
    back: { x: 540, y: 1652 },
    next: { x: 540, y: 1652 },
  },
  NotEnoughCoins: {
    name: "NotEnoughCoins",
    colors: [
      { x: 200, y: 560, r: 33, g: 207, b: 247, match: true, threshold: 50 },
      { x: 540, y: 560, r: 33, g: 199, b: 239, match: true, threshold: 50 },
      { x: 880, y: 560, r: 33, g: 199, b: 239, match: true, threshold: 50 },
      { x: 200, y: 1220, r: 24, g: 190, b: 231, match: true, threshold: 50 },
      { x: 880, y: 1220, r: 33, g: 199, b: 239, match: true, threshold: 50 },
      { x: 200, y: 1072, r: 239, g: 170, b: 8, match: true, threshold: 50 },
      { x: 540, y: 1072, r: 57, g: 93, b: 148, match: true, threshold: 50 },
      { x: 620, y: 1072, r: 247, g: 178, b: 16, match: true, threshold: 50 },
      { x: 540, y: 1320, r: 8, g: 20, b: 24, match: true, threshold: 50 },
    ],
    back: { x: 315, y: 1072 },
    next: { x: 315, y: 1072 },
  },
  BoxTenTimeRefused: {
    name: "BoxTenTimeRefused",
    targeted: true,
    colors: [
      { x: 170, y: 725, r: 33, g: 200, b: 240, match: true, threshold: 40 },
      { x: 540, y: 725, r: 32, g: 198, b: 235, match: true, threshold: 40 },
      { x: 910, y: 725, r: 33, g: 200, b: 240, match: true, threshold: 40 },
      { x: 200, y: 790, r: 40, g: 72, b: 116, match: true, threshold: 40 },
      { x: 880, y: 790, r: 40, g: 74, b: 119, match: true, threshold: 40 },
      { x: 540, y: 884, r: 55, g: 93, b: 145, match: true, threshold: 40 },
      { x: 200, y: 960, r: 41, g: 74, b: 119, match: true, threshold: 40 },
      { x: 880, y: 960, r: 40, g: 71, b: 115, match: true, threshold: 40 },
      { x: 359, y: 1025, r: 32, g: 195, b: 234, match: true, threshold: 40 },
      { x: 780, y: 1025, r: 32, g: 197, b: 234, match: true, threshold: 40 },
    ],
    back: { x: 540, y: 880 },
    next: { x: 540, y: 880 },
  },
  GamePause: {
    name: "GamePause",
    colors: [
      { x: 366, y: 654, r: 255, g: 251, b: 254, match: true, threshold: 80 },
      { x: 155, y: 1227, r: 245, g: 179, b: 8, match: true, threshold: 80 },
      { x: 623, y: 1221, r: 255, g: 192, b: 8, match: true, threshold: 80 },
      { x: 477, y: 1595, r: 246, g: 178, b: 7, match: true, threshold: 40 },
    ],
    back: { x: 761, y: 1248 },
    next: { x: 539, y: 1657 },
  },
  GamePlaying480x800: {
    name: "GamePlaying",
    colors: [
      { x: 916, y: 198, r: 253, g: 216, b: 0, match: true, threshold: 80 },
      { x: 916, y: 318, r: 241, g: 161, b: 8, match: true, threshold: 80 },
      { x: 916, y: 1688, r: 242, g: 161, b: 8, match: true, threshold: 80 },
    ],
    back: { x: 986, y: 273 },
    next: { x: 986, y: 273 },
  },
  GamePlaying: {
    name: "GamePlaying",
    colors: GamePlayingHudProbes,
    back: { x: 986, y: 273 },
    next: { x: 986, y: 273 },
  },
  GamePlayingFever: {
    name: "GamePlaying",
    variant: "fever-time",
    colors: GamePlayingHudProbes.concat(FeverProbes),
    back: { x: 986, y: 273 },
    next: { x: 986, y: 273 },
  },
  GamePlayingLastSeconds: {
    name: "GamePlaying",
    variant: "last-seconds",
    colors: [
      { x: 864, y: 198, r: 222, g: 213, b: 29, match: true, threshold: 95 },
      { x: 894, y: 288, r: 223, g: 185, b: 29, match: true, threshold: 85 },
      { x: 1005, y: 312, r: 190, g: 233, b: 227, match: true, threshold: 90 },
      { x: 828, y: 1584, r: 222, g: 234, b: 227, match: true, threshold: 60 },
      { x: 909, y: 1545, r: 227, g: 187, b: 40, match: true, threshold: 86 },
      { x: 252, y: 1590, r: 167, g: 202, b: 232, match: true, threshold: 80 },
    ],
    back: { x: 986, y: 273 },
    next: { x: 986, y: 273 },
  },
  RootDetectionLdp1080p480dpiEn: {
    name: "RootDetection",
    colors: [
      { x: 80, y: 690, r: 255, g: 255, b: 255, match: true, threshold: 25 },
      { x: 70, y: 680, r: 255, g: 255, b: 255, match: false, threshold: 25 },
      { x: 1e3, y: 1300, r: 255, g: 255, b: 255, match: true, threshold: 37 },
      { x: 1010, y: 1310, r: 255, g: 255, b: 255, match: false, threshold: 25 },
    ],
    back: { x: 855, y: 1224 },
    next: { x: 855, y: 1224 },
  },
  RootDetectionLdp1080p480dpiJp: {
    name: "RootDetection",
    colors: [
      { x: 80, y: 635, r: 255, g: 255, b: 255, match: true, threshold: 25 },
      { x: 70, y: 625, r: 255, g: 255, b: 255, match: false, threshold: 25 },
      { x: 1e3, y: 1360, r: 255, g: 255, b: 255, match: true, threshold: 25 },
      { x: 1010, y: 1370, r: 255, g: 255, b: 255, match: false, threshold: 25 },
    ],
    back: { x: 850, y: 1280 },
    next: { x: 850, y: 1280 },
  },
  RootDetectionLdp480x800x160dpiEn: {
    name: "RootDetection",
    colors: [
      { x: 90, y: 780, r: 253, g: 253, b: 253, match: true, threshold: 25 },
      { x: 65, y: 745, r: 255, g: 255, b: 255, match: false, threshold: 25 },
      { x: 990, y: 1190, r: 252, g: 252, b: 252, match: true, threshold: 25 },
      { x: 1015, y: 1225, r: 255, g: 255, b: 255, match: false, threshold: 25 },
    ],
    back: { x: 885, y: 1135 },
    next: { x: 885, y: 1135 },
  },
  RootDetectionNox1080p360dpiEn: {
    name: "RootDetection",
    colors: [
      { x: 135, y: 795, r: 255, g: 255, b: 255, match: true, threshold: 25 },
      { x: 125, y: 785, r: 255, g: 255, b: 255, match: false, threshold: 25 },
      { x: 945, y: 1170, r: 255, g: 255, b: 255, match: true, threshold: 25 },
      { x: 955, y: 1180, r: 255, g: 255, b: 255, match: false, threshold: 25 },
    ],
    back: { x: 850, y: 1115 },
    next: { x: 850, y: 1115 },
  },
  RootDetectionNox480x800x160dpiJp: {
    name: "RootDetection",
    colors: [
      { x: 85, y: 735, r: 255, g: 255, b: 255, match: true, threshold: 29 },
      { x: 75, y: 725, r: 255, g: 255, b: 255, match: false, threshold: 25 },
      { x: 995, y: 1240, r: 255, g: 255, b: 255, match: true, threshold: 25 },
      { x: 1005, y: 1250, r: 255, g: 255, b: 255, match: false, threshold: 25 },
    ],
    back: { x: 885, y: 1170 },
    next: { x: 885, y: 1170 },
  },
  RootDetectionNox480x800x160dpiEn: {
    name: "RootDetection",
    colors: [
      { x: 85, y: 760, r: 255, g: 255, b: 255, match: true, threshold: 25 },
      { x: 75, y: 750, r: 255, g: 255, b: 255, match: false, threshold: 25 },
      { x: 995, y: 1215, r: 255, g: 255, b: 255, match: true, threshold: 30 },
      { x: 1005, y: 1225, r: 255, g: 255, b: 255, match: false, threshold: 25 },
    ],
    back: { x: 885, y: 1150 },
    next: { x: 885, y: 1150 },
  },
  RootDetectionSamsungA20En: {
    name: "RootDetection",
    colors: [
      { x: 60, y: 440, r: 255, g: 255, b: 255, match: true, threshold: 29 },
      { x: 50, y: 440, r: 255, g: 255, b: 255, match: false, threshold: 25 },
      { x: 60, y: 430, r: 255, g: 255, b: 255, match: false, threshold: 25 },
      { x: 1020, y: 1310, r: 255, g: 255, b: 255, match: true, threshold: 40 },
      { x: 1020, y: 1320, r: 255, g: 255, b: 255, match: false, threshold: 25 },
      { x: 1010, y: 1325, r: 255, g: 255, b: 255, match: false, threshold: 25 },
    ],
    back: { x: 850, y: 1230 },
    next: { x: 850, y: 1230 },
  },
  RootDetection1080pEn: {
    name: "RootDetection",
    colors: [
      { x: 950, y: 868, r: 255, g: 255, b: 255, match: true, threshold: 40 },
      { x: 540, y: 1100, r: 255, g: 255, b: 255, match: true, threshold: 25 },
      { x: 540, y: 300, r: 255, g: 255, b: 255, match: false, threshold: 25 },
      { x: 540, y: 1500, r: 255, g: 255, b: 255, match: false, threshold: 25 },
    ],
    back: { x: 932, y: 1059 },
    next: { x: 932, y: 1059 },
  },
  MagicalTime: {
    name: "MagicalTime",
    variant: "pre-2025",
    colors: [
      { x: 592, y: 858, r: 255, g: 97, b: 124, match: true, threshold: 80 },
      { x: 701, y: 1224, r: 247, g: 173, b: 10, match: true, threshold: 80 },
      { x: 223, y: 1219, r: 243, g: 171, b: 0, match: true, threshold: 80 },
      { x: 301, y: 512, r: 252, g: 250, b: 251, match: true, threshold: 75 },
    ],
    back: { x: 315, y: 1220 },
    next: { x: 761, y: 1224 },
  },
  MagicalTime2025: {
    name: "MagicalTime",
    variant: "2025",
    colors: [
      { x: 200, y: 530, r: 33, g: 205, b: 241, match: true, threshold: 80 },
      { x: 301, y: 640, r: 255, g: 254, b: 255, match: true, threshold: 75 },
      { x: 300, y: 1325, r: 247, g: 186, b: 8, match: true, threshold: 80 },
      { x: 545, y: 1330, r: 57, g: 96, b: 148, match: true, threshold: 80 },
      { x: 700, y: 1330, r: 247, g: 181, b: 8, match: true, threshold: 80 },
    ],
    back: { x: 320, y: 1355 },
    next: { x: 767, y: 1355 },
  },
  MagicalTimeJp: {
    name: "MagicalTime",
    variant: "jp",
    colors: [
      { x: 614, y: 412, r: 34, g: 201, b: 236, match: true, threshold: 80 },
      { x: 306, y: 505, r: 249, g: 249, b: 249, match: true, threshold: 75 },
      { x: 206, y: 1220, r: 241, g: 174, b: 9, match: true, threshold: 80 },
      { x: 426, y: 1220, r: 242, g: 175, b: 10, match: true, threshold: 80 },
      { x: 540, y: 1220, r: 61, g: 98, b: 150, match: true, threshold: 80 },
      { x: 704, y: 1199, r: 242, g: 178, b: 11, match: true, threshold: 80 },
      { x: 809, y: 1436, r: 33, g: 194, b: 230, match: true, threshold: 80 },
    ],
    back: { x: 314, y: 1219 },
    next: { x: 762, y: 1219 },
  },
  OutOfMedals: {
    name: "OutOfMedals",
    colors: [
      { x: 127, y: 873, r: 74, g: 74, b: 74, match: true, threshold: 80 },
      { x: 186, y: 898, r: 255, g: 213, b: 188, match: true, threshold: 80 },
      { x: 865, y: 879, r: 247, g: 251, b: 255, match: true, threshold: 80 },
      { x: 474, y: 1065, r: 238, g: 174, b: 8, match: true, threshold: 80 },
      { x: 540, y: 1070, r: 56, g: 91, b: 140, match: true, threshold: 80 },
      { x: 595, y: 1066, r: 238, g: 171, b: 8, match: true, threshold: 80 },
    ],
    back: { x: 300, y: 1080 },
    next: { x: 300, y: 1080 },
  },
  NetworkDisable: {
    name: "NetworkDisable",
    colors: [
      { x: 478, y: 1080, r: 236, g: 94, b: 116, match: true, threshold: 80 },
      { x: 932, y: 1077, r: 232, g: 171, b: 5, match: true, threshold: 80 },
    ],
    back: { x: 885, y: 1080 },
    next: { x: 885, y: 1084 },
  },
  NetworkTimeout: {
    name: "NetworkTimeout",
    colors: [
      { x: 530, y: 590, r: 33, g: 197, b: 234, match: true, threshold: 80 },
      { x: 530, y: 620, r: 59, g: 94, b: 148, match: true, threshold: 80 },
      { x: 478, y: 1080, r: 232, g: 171, b: 5, match: true, threshold: 80 },
      { x: 932, y: 1077, r: 232, g: 171, b: 5, match: true, threshold: 80 },
      { x: 530, y: 1150, r: 59, g: 94, b: 148, match: true, threshold: 80 },
      { x: 530, y: 1170, r: 33, g: 197, b: 234, match: true, threshold: 80 },
    ],
    back: { x: 885, y: 1084 },
    next: { x: 885, y: 1084 },
  },
  FriendInfo: {
    name: "FriendInfo",
    colors: [
      { x: 565, y: 576, r: 31, g: 190, b: 220, match: true, threshold: 80 },
      { x: 547, y: 1195, r: 27, g: 192, b: 222, match: true, threshold: 80 },
      { x: 554, y: 1332, r: 238, g: 186, b: 12, match: true, threshold: 80 },
    ],
    back: { x: 576, y: 1408 },
    next: { x: 576, y: 1408 },
  },
  TsumLevelUp: {
    name: "TsumLevelUp",
    variant: "no-bonus",
    colors: LevelUpDimmedChrome.concat([
      { x: 661, y: 425, r: 54, g: 92, b: 145, match: true, threshold: 75 },
      { x: 453, y: 790, r: 52, g: 90, b: 143, match: true, threshold: 65 },
      { x: 443, y: 1025, r: 57, g: 94, b: 150, match: true, threshold: 65 },
      { x: 669, y: 1367, r: 56, g: 95, b: 148, match: true, threshold: 80 },
    ]),
    back: { x: 300, y: 1660 },
    next: { x: 300, y: 1660 },
  },
  TsumLevelUp5to4Bonus: {
    name: "TsumLevelUp",
    variant: "5to4-bonus",
    colors: LevelUpDimmedChrome.concat([
      { x: 450, y: 641, r: 57, g: 95, b: 148, match: true, threshold: 40 },
      { x: 216, y: 864, r: 24, g: 56, b: 99, match: true, threshold: 40 },
      { x: 450, y: 1271, r: 56, g: 94, b: 147, match: true, threshold: 40 },
      { x: 450, y: 1379, r: 54, g: 92, b: 145, match: true, threshold: 80 },
    ]),
    back: { x: 300, y: 1660 },
    next: { x: 300, y: 1660 },
  },
  TsumLevelUpSingleTsum: {
    name: "TsumLevelUp",
    variant: "single-tsum",
    colors: LevelUpDimmedChrome.concat([
      { x: 239, y: 971, r: 33, g: 60, b: 107, match: true, threshold: 40 },
      { x: 302, y: 1046, r: 24, g: 55, b: 99, match: true, threshold: 40 },
      { x: 772, y: 1048, r: 33, g: 65, b: 108, match: true, threshold: 40 },
      { x: 791, y: 1034, r: 33, g: 64, b: 107, match: true, threshold: 40 },
      { x: 821, y: 997, r: 34, g: 67, b: 109, match: true, threshold: 40 },
      { x: 845, y: 1010, r: 24, g: 54, b: 90, match: true, threshold: 45 },
    ]),
    back: { x: 300, y: 1660 },
    next: { x: 300, y: 1660 },
  },
  HighScore: {
    name: "HighScore",
    colors: [
      { x: 576, y: 1325, r: 238, g: 187, b: 10, match: true, threshold: 80 },
      { x: 576, y: 1082, r: 33, g: 194, b: 231, match: true, threshold: 80 },
      { x: 576, y: 762, r: 33, g: 194, b: 231, match: true, threshold: 80 },
      { x: 576, y: 820, r: 64, g: 109, b: 171, match: true, threshold: 80 },
    ],
    back: { x: 576, y: 1325 },
    next: { x: 576, y: 1325 },
  },
  AccountLevelUp: {
    name: "AccountLevelUp",
    colors: [
      { x: 234, y: 237, r: 255, g: 138, b: 0, match: true, threshold: 80 },
      { x: 234, y: 273, r: 255, g: 150, b: 0, match: true, threshold: 80 },
      { x: 582, y: 237, r: 255, g: 139, b: 0, match: true, threshold: 80 },
      { x: 678, y: 237, r: 255, g: 138, b: 0, match: true, threshold: 80 },
      { x: 414, y: 615, r: 255, g: 200, b: 40, match: true, threshold: 80 },
      { x: 582, y: 575, r: 255, g: 235, b: 140, match: true, threshold: 80 },
      { x: 468, y: 790, r: 173, g: 57, b: 7, match: true, threshold: 80 },
      { x: 564, y: 822, r: 173, g: 73, b: 16, match: true, threshold: 80 },
      { x: 600, y: 826, r: 173, g: 67, b: 16, match: true, threshold: 80 },
    ],
    back: { x: 540, y: 1652 },
    next: { x: 540, y: 1652 },
  },
  EventMain: {
    name: "EventMain",
    colors: [
      { x: 170, y: 1589, r: 255, g: 223, b: 74, match: true, threshold: 60 },
      { x: 107, y: 1730, r: 231, g: 121, b: 0, match: true, threshold: 60 },
      { x: 56, y: 1625, r: 247, g: 180, b: 8, match: true, threshold: 60 },
      { x: 524, y: 1583, r: 247, g: 190, b: 8, match: true, threshold: 60 },
      { x: 500, y: 1715, r: 239, g: 154, b: 8, match: true, threshold: 60 },
      { x: 1010, y: 1604, r: 247, g: 190, b: 8, match: true, threshold: 60 },
      { x: 884, y: 1724, r: 231, g: 136, b: 0, match: true, threshold: 60 },
      { x: 1022, y: 1676, r: 246, g: 169, b: 0, match: true, threshold: 60 },
      { x: 326, y: 1604, r: 8, g: 19, b: 31, match: true, threshold: 60 },
      { x: 755, y: 1601, r: 8, g: 20, b: 31, match: true, threshold: 60 },
    ],
    back: { x: 540, y: 1655 },
    next: { x: 540, y: 1655 },
  },
  EventCardReveal: {
    name: "EventCardReveal",
    colors: [
      { x: 134, y: 836, r: 8, g: 4, b: 0, match: true, threshold: 40 },
      { x: 128, y: 908, r: 16, g: 8, b: 0, match: true, threshold: 40 },
      { x: 170, y: 968, r: 0, g: 12, b: 8, match: true, threshold: 40 },
      { x: 152, y: 998, r: 0, g: 12, b: 8, match: true, threshold: 40 },
      { x: 932, y: 428, r: 0, g: 12, b: 8, match: true, threshold: 40 },
      { x: 914, y: 524, r: 0, g: 12, b: 8, match: true, threshold: 40 },
      { x: 926, y: 800, r: 0, g: 12, b: 8, match: true, threshold: 40 },
      { x: 908, y: 1004, r: 0, g: 12, b: 8, match: true, threshold: 40 },
      { x: 176, y: 281, r: 0, g: 4, b: 8, match: true, threshold: 40 },
      { x: 854, y: 1556, r: 0, g: 4, b: 0, match: true, threshold: 40 },
    ],
    back: { x: 540, y: 1e3 },
    next: { x: 540, y: 1e3 },
  },
  EventGift: {
    name: "EventGift",
    colors: [
      { x: 431, y: 539, r: 26, g: 193, b: 233, match: true, threshold: 50 },
      { x: 119, y: 551, r: 26, g: 197, b: 233, match: true, threshold: 50 },
      { x: 275, y: 1217, r: 31, g: 197, b: 238, match: true, threshold: 50 },
      { x: 665, y: 1193, r: 31, g: 199, b: 239, match: true, threshold: 50 },
      { x: 452, y: 662, r: 255, g: 251, b: 115, match: true, threshold: 40 },
      { x: 614, y: 662, r: 255, g: 251, b: 115, match: true, threshold: 40 },
      { x: 542, y: 1382, r: 247, g: 174, b: 8, match: true, threshold: 40 },
      { x: 524, y: 1388, r: 247, g: 174, b: 8, match: true, threshold: 40 },
      { x: 542, y: 1418, r: 247, g: 174, b: 8, match: true, threshold: 40 },
    ],
    back: { x: 540, y: 1400 },
    next: { x: 540, y: 1400 },
  },
  EventGiftLastPrize: {
    name: "EventGift",
    variant: "lastPrize",
    colors: [
      { x: 431, y: 539, r: 26, g: 193, b: 233, match: true, threshold: 50 },
      { x: 119, y: 551, r: 26, g: 197, b: 233, match: true, threshold: 50 },
      { x: 275, y: 1217, r: 31, g: 197, b: 238, match: true, threshold: 50 },
      { x: 665, y: 1193, r: 31, g: 199, b: 239, match: true, threshold: 50 },
      { x: 290, y: 700, r: 243, g: 186, b: 65, match: true, threshold: 120 },
      { x: 350, y: 705, r: 246, g: 190, b: 64, match: true, threshold: 120 },
      { x: 542, y: 1382, r: 247, g: 174, b: 8, match: true, threshold: 40 },
      { x: 524, y: 1388, r: 247, g: 174, b: 8, match: true, threshold: 40 },
      { x: 542, y: 1418, r: 247, g: 174, b: 8, match: true, threshold: 40 },
    ],
    back: { x: 540, y: 1400 },
    next: { x: 540, y: 1400 },
  },
  ClosePage: {
    name: "ClosePage",
    colors: [
      { x: 540, y: 1588, r: 233, g: 180, b: 10, match: true, threshold: 80 },
    ],
    back: { x: 576, y: 1660 },
    next: { x: 576, y: 1660 },
  },
  ReceiveSkillTicket: {
    name: "ReceiveSkillTicket",
    colors: [
      { x: 405, y: 806, r: 240, g: 155, b: 20, match: true, threshold: 80 },
      { x: 488, y: 839, r: 244, g: 164, b: 23, match: true, threshold: 80 },
      { x: 502, y: 821, r: 255, g: 255, b: 255, match: true, threshold: 40 },
      { x: 390, y: 824, r: 58, g: 92, b: 142, match: true, threshold: 80 },
      { x: 522, y: 812, r: 60, g: 95, b: 147, match: true, threshold: 80 },
      { x: 874, y: 1098, r: 238, g: 174, b: 8, match: true, threshold: 80 },
      { x: 198, y: 1095, r: 239, g: 174, b: 8, match: true, threshold: 80 },
      { x: 160, y: 1545, r: 0, g: 4, b: 8, match: true, threshold: 80 },
      { x: 526, y: 553, r: 33, g: 195, b: 231, match: true, threshold: 80 },
    ],
    back: { x: 198, y: 1095 },
    next: { x: 874, y: 1098 },
  },
  ReceivePremiumTicket: {
    name: "ReceivePremiumTicket",
    colors: [
      { x: 405, y: 806, r: 216, g: 20, b: 25, match: true, threshold: 80 },
      { x: 488, y: 839, r: 208, g: 20, b: 23, match: true, threshold: 80 },
      { x: 502, y: 821, r: 255, g: 247, b: 181, match: true, threshold: 40 },
      { x: 390, y: 824, r: 58, g: 92, b: 142, match: true, threshold: 80 },
      { x: 522, y: 812, r: 60, g: 95, b: 147, match: true, threshold: 80 },
      { x: 874, y: 1098, r: 238, g: 174, b: 8, match: true, threshold: 80 },
      { x: 198, y: 1095, r: 239, g: 174, b: 8, match: true, threshold: 80 },
      { x: 160, y: 1545, r: 0, g: 4, b: 8, match: true, threshold: 80 },
      { x: 526, y: 553, r: 33, g: 195, b: 231, match: true, threshold: 80 },
    ],
    back: { x: 198, y: 1095 },
    next: { x: 874, y: 1098 },
  },
  ReceiveHeartWithoutCoins: {
    name: "ReceiveHeartWithoutCoins",
    targeted: true,
    colors: [
      { x: 360, y: 570, r: 33, g: 198, b: 233, match: true, threshold: 30 },
      { x: 400, y: 620, r: 61, g: 94, b: 147, match: true, threshold: 30 },
      { x: 460, y: 820, r: 222, g: 61, b: 148, match: true, threshold: 30 },
      { x: 420, y: 1100, r: 238, g: 174, b: 8, match: true, threshold: 30 },
      { x: 860, y: 1100, r: 238, g: 174, b: 8, match: true, threshold: 30 },
      { x: 540, y: 1100, r: 58, g: 94, b: 146, match: true, threshold: 30 },
      { x: 550, y: 1600, r: 49, g: 36, b: 0, match: true, threshold: 30 },
    ],
    back: { x: 420, y: 1100 },
    next: { x: 860, y: 1100 },
  },
  ExtraUpdateJp: {
    name: "ExtraUpdate",
    colors: [
      { x: 104, y: 556, r: 36, g: 204, b: 239, match: true, threshold: 80 },
      { x: 104, y: 1194, r: 36, g: 204, b: 239, match: true, threshold: 80 },
      { x: 700, y: 1100, r: 238, g: 174, b: 8, match: true, threshold: 80 },
      { x: 200, y: 1100, r: 238, g: 174, b: 8, match: true, threshold: 80 },
      { x: 644, y: 676, r: 248, g: 248, b: 248, match: true, threshold: 80 },
      { x: 694, y: 676, r: 248, g: 248, b: 248, match: true, threshold: 80 },
      { x: 668, y: 676, r: 58, g: 93, b: 148, match: true, threshold: 80 },
      { x: 422, y: 998, r: 48, g: 93, b: 148, match: true, threshold: 80 },
      { x: 406, y: 998, r: 248, g: 248, b: 248, match: true, threshold: 80 },
      { x: 434, y: 998, r: 248, g: 248, b: 248, match: true, threshold: 80 },
    ],
    back: { x: 770, y: 1100 },
    next: { x: 770, y: 1100 },
  },
  ExtraUpdateEn: {
    name: "ExtraUpdate",
    colors: [
      { x: 104, y: 556, r: 36, g: 204, b: 239, match: true, threshold: 80 },
      { x: 104, y: 1194, r: 36, g: 204, b: 239, match: true, threshold: 80 },
      { x: 700, y: 1100, r: 238, g: 174, b: 8, match: true, threshold: 80 },
      { x: 200, y: 1100, r: 238, g: 174, b: 8, match: true, threshold: 80 },
      { x: 520, y: 680, r: 248, g: 248, b: 248, match: true, threshold: 80 },
      { x: 558, y: 680, r: 248, g: 248, b: 248, match: true, threshold: 80 },
      { x: 538, y: 680, r: 55, g: 94, b: 148, match: true, threshold: 80 },
      { x: 674, y: 1002, r: 60, g: 100, b: 150, match: true, threshold: 80 },
      { x: 662, y: 1002, r: 240, g: 240, b: 240, match: true, threshold: 80 },
      { x: 686, y: 1002, r: 240, g: 240, b: 240, match: true, threshold: 80 },
    ],
    back: { x: 770, y: 1100 },
    next: { x: 770, y: 1100 },
  },
  RubyResetDifficulty: {
    name: "RubyResetDifficulty",
    colors: [
      { x: 594, y: 972, r: 247, g: 81, b: 82, match: true, threshold: 80 },
      { x: 610, y: 1166, r: 189, g: 0, b: 41, match: true, threshold: 80 },
      { x: 588, y: 1096, r: 25, g: 174, b: 214, match: true, threshold: 80 },
      { x: 867, y: 1270, r: 238, g: 174, b: 8, match: true, threshold: 80 },
      { x: 425, y: 1275, r: 238, g: 174, b: 8, match: true, threshold: 80 },
    ],
    back: { x: 425, y: 1275 },
    next: { x: 867, y: 1270 },
  },
};
var PageProfiles = {
  GamePlaying: {
    kind: "permanent",
    roles: ["board", "gameUp"],
    note:
      "The board. It does end on its own when the round timer runs out, but " +
      "not on a window anything can wait out -- the script plays until the HUD " +
      "stops fingerprinting, which is what confirmGameOver is for.",
  },
  GamePause: {
    kind: "permanent",
    roles: ["board", "gameUp"],
    note: "Pause menu; Continue resumes it.",
  },
  ScorePage: {
    kind: "permanent",
    roles: ["tally"],
    note:
      "Post-round tally. Close and Play both wait; after a point battle it " +
      "draws Close alone, centred.",
  },
  HighScore: {
    kind: "permanent",
    roles: ["preTally"],
    note: "New-record panel with a close button.",
  },
  TsumLevelUp: {
    kind: "transient",
    roles: ["preTally"],
    durationMs: 2900,
    note:
      "The post-round panel listing what each tsum in the party earned -- the " +
      "one with Close and Share. Not the banner that flashes over the board " +
      "mid-round, which is an animation rather than a page and has no " +
      "fingerprint, and not `AccountLevelUp`, which is the player ranking up.",
  },
  AccountLevelUp: {
    kind: "permanent",
    roles: ["preTally"],
    note:
      "The player's own rank going up. It arrives a moment after the score " +
      "tally and sits on top of it until Close is pressed, so unlike " +
      "`TsumLevelUp` there is no window to wait out.",
  },
  EventMain: {
    kind: "permanent",
    roles: ["preTally"],
    note:
      "The event's own page, reached by tapping the result overlay away. " +
      "Close is what puts the score tally back in front.",
  },
  EventCardReveal: {
    kind: "permanent",
    roles: ["preTally"],
    note:
      'The event\'s card reveal, "Tap to Next" -- put up at its milestones ' +
      "on the way to the tally. Waits for input; any tap moves it on.",
  },
  EventGift: {
    kind: "permanent",
    roles: ["preTally"],
    note:
      'The GET! gift dialog ("Claim your gift from your mailbox") with its ' +
      "Close. The game's generic reward dialog; the event raises it after a " +
      "card reveal, and the Pick-Up Capsule ends on it when the prize is an " +
      'item rather than a tsum. Also "Last Prize!" (the `lastPrize` ' +
      "configuration), the same dialog over the store once the last capsule " +
      "is bought.",
  },
  MagicalTime: {
    kind: "permanent",
    roles: ["preTally", "interrupt"],
    measured: false,
    note:
      "The offer to play on for a time ticket, and the one page here that " +
      "plainly runs a countdown: left alone it cancels itself. The script " +
      "cancels it anyway (accepting spends tickets and then rubies), so the " +
      "window is only used to keep the navigation band from tapping into the " +
      "screen behind it. Ten seconds is the observed order of magnitude, not " +
      "a timed figure -- see DEVELOPMENT.md on how to measure it.",
  },
  StartPage: {
    kind: "permanent",
    roles: ["gameUp"],
    note: "Pre-round screen: items, Start, Tsums.",
  },
  FriendPage: {
    kind: "permanent",
    roles: ["heartSweep"],
    note: "The hub the script navigates back to.",
  },
  FriendInfo: {
    kind: "permanent",
    roles: ["heartSweep"],
    note: "A friend card, or the settings social panel.",
  },
  ProfilePage: {
    kind: "permanent",
    roles: ["heartSweep"],
    note:
      "The Home tab of the hub -- your own tsum, high score and the daily " +
      "missions. Named for the profile it shows rather than for the tab; " +
      "`StartPage` is the pre-round screen, not this.",
  },
  SquarePage: { kind: "permanent" },
  ClosePage: {
    kind: "permanent",
    note:
      "Not one screen: a deliberate single-pixel catch-all for anything with " +
      "the standard close button at centre bottom (events, My Info, settings).",
  },
  TapOpenPage: { kind: "permanent", note: 'Waits for the "TAP!" it asks for.' },
  TapOpenPageDeprecated: {
    kind: "permanent",
    note:
      "Older capsule art for the same screen. Also what the capsule machine " +
      "reads as while it turns after the tap -- the same art without the " +
      "prompt -- which the Box Buying sweep taps through blind.",
  },
  TsumsPage: { kind: "permanent", roles: ["gameUp"] },
  TsumSortOrder: {
    kind: "permanent",
    note: "The collection's Change Order dialog; Close is the only exit.",
  },
  RaiseLevelCap: {
    kind: "permanent",
    note: "Cancel / OK, and OK spends the coins.",
  },
  LevelCapRaised: {
    kind: "permanent",
    note:
      'The "level cap has been raised" toast. Like `HeartSent` -- whose ' +
      "sprite it is -- it carries no button and does not clear itself; a tap " +
      "anywhere is the only way past it.",
  },
  TsumTsumStorePage: { kind: "permanent", roles: ["gameUp"] },
  ConfirmPurchasePage: { kind: "permanent", note: "OK / Cancel." },
  BoxPurchasedPage: {
    kind: "permanent",
    note:
      "One box's reveal card, with Close. What a 1-Time purchase ends on -- " +
      "a Pick-Up Capsule that drops a tsum too; a 10-Time one shows ten of " +
      'these without the Close and then `BoxPurchaseResult`. Also the "You ' +
      'got a Patch!" popup (the `patch` configuration), which a purchase ' +
      "carrying a patch shows after its reveals, with a Close of its own.",
  },
  BoxPurchaseResult: {
    kind: "permanent",
    note:
      "The 10-box tally: all ten in a grid, and Close. Only a 10-Time " +
      "purchase reaches it.",
  },
  NotEnoughCoins: {
    kind: "permanent",
    note:
      "Cancel / Buy with Rubies, over whatever asked for the coins. Both " +
      "anchors are Cancel -- see the `Page` entry.",
  },
  BoxTenTimeRefused: {
    kind: "permanent",
    note:
      'The "You can\'t use 10-Time Purchases" toast: the box holds fewer ' +
      "than ten. Like `HeartSent`, whose sprite it is, it carries no button " +
      "and waits for a tap anywhere. Targeted -- only the Box Buying sweep " +
      "asks for it, right after pressing 10-Time Purchase.",
  },
  OutOfMedals: { kind: "permanent", note: "Two buttons; neither times out." },
  RubyResetDifficulty: { kind: "permanent", note: "OK / Cancel." },
  MailBox: { kind: "permanent" },
  Received: {
    kind: "permanent",
    roles: ["heartSweep"],
    note: "The received-items panel, with OK.",
  },
  ReceiveHeart: { kind: "permanent" },
  ReceiveHeartWithoutCoins: { kind: "permanent" },
  ReceiveSkillTicket: { kind: "permanent" },
  ReceivePremiumTicket: { kind: "permanent" },
  GiftHeart: { kind: "permanent", roles: ["heartSweep"] },
  HeartSent: {
    kind: "permanent",
    roles: ["heartSweep"],
    note:
      'The "Heart sent!" toast. It carries no button, but it does not clear ' +
      "itself either -- it waits for a tap anywhere, so it is permanent by " +
      "the definition that matters here: left alone it is still there, and " +
      "the only way past it is a tap.",
  },
  TodayMission: { kind: "permanent" },
  TodayMissions: { kind: "permanent" },
  RootDetection: {
    kind: "permanent",
    roles: ["interrupt"],
    note:
      "An Android AlertDialog rather than a game screen, and it never goes " +
      "away by itself -- see dialogs.ts for why it is dismissed structurally " +
      "instead of by the recorded coordinates.",
  },
  NetworkDisable: {
    kind: "permanent",
    roles: ["interrupt"],
    note: "OK button.",
  },
  NetworkTimeout: {
    kind: "permanent",
    roles: ["interrupt"],
    note: "OK button.",
  },
  ExtraUpdate: { kind: "permanent", note: "OK / Cancel." },
  unknown: {
    kind: "permanent",
    note:
      "What the router reports when nothing fingerprinted. Permanent is the " +
      "safe reading: an unrecognised screen that would have cleared itself " +
      "costs one wasted escape attempt, where treating a stuck one as " +
      "transient would wait forever.",
  },
};
var HeartColumn = {
  x: 910,
  fromY: 556,
  toY: 1354,
  step: 4,
  color: { r: 222, g: 85, b: 140 },
  threshold: 50,
  minRun: 24,
  scoreOffsetY: 35,
};
var FriendListSample = {
  xs: [200, 420, 640, 860],
  fromY: 580,
  toY: 1340,
  step: 40,
  threshold: 40,
  minMoved: 8,
};
var HeartScrollPath = {
  x: 900,
  down: [1304, 1102, 895, 698, 502],
  up: [698, 895, 1102, 1304, 1500],
  settleMs: 900,
};
var CollectionGrid = {
  cells: [
    { x: 190, y: 1075 },
    { x: 424, y: 1075 },
    { x: 659, y: 1075 },
    { x: 893, y: 1075 },
    { x: 190, y: 1330 },
    { x: 424, y: 1330 },
    { x: 659, y: 1330 },
    { x: 893, y: 1330 },
  ],
  lockBadges: [
    { x: 190, y: 1195 },
    { x: 424, y: 1195 },
    { x: 659, y: 1195 },
    { x: 894, y: 1195 },
    { x: 190, y: 1450 },
    { x: 424, y: 1450 },
    { x: 659, y: 1450 },
    { x: 894, y: 1450 },
  ],
  lockSamples: [
    { dx: -9, dy: -9 },
    { dx: 6, dy: -9 },
    { dx: -9, dy: 0 },
    { dx: 6, dy: 0 },
    { dx: -9, dy: 9 },
    { dx: 6, dy: 9 },
  ],
  lockColor: { r: 239, g: 247, b: 255 },
  lockDiff: 60,
  lockVotes: 3,
  raiseCap: { x: 110, y: 765 },
  raiseCapSamples: [
    { dx: -36, dy: -12 },
    { dx: 36, dy: -12 },
    { dx: -36, dy: 12 },
    { dx: 36, dy: 12 },
  ],
  raiseCapColor: { r: 243, g: 174, b: 8 },
  raiseCapDiff: 50,
  nextPage: { x: 1030, y: 1193 },
  prevPage: { x: 50, y: 1193 },
  prevPageSamples: [
    { dx: 0, dy: -27 },
    { dx: -9, dy: -9 },
    { dx: 0, dy: 0 },
    { dx: 0, dy: 9 },
    { dx: 0, dy: 27 },
  ],
  prevPageColor: { r: 220, g: 244, b: 253 },
  prevPageDiff: 60,
  prevPageVotes: 3,
  nextPageSamples: [
    { dx: 0, dy: -27 },
    { dx: 9, dy: -9 },
    { dx: 0, dy: 0 },
    { dx: 0, dy: 9 },
    { dx: 0, dy: 27 },
  ],
  bodySamples: [
    { dx: -85, dy: 0 },
    { dx: 85, dy: 0 },
    { dx: -80, dy: 40 },
    { dx: 80, dy: 40 },
  ],
  bodyColor: { r: 37, g: 107, b: 192 },
  bodyDiff: 32,
  selectedColor: { r: 239, g: 174, b: 20 },
  selectedDiff: 60,
  bodyVotes: 2,
  loadingSamples: [
    { dx: 0, dy: -40 },
    { dx: -30, dy: 0 },
    { dx: 0, dy: 0 },
  ],
  loadingColor: { r: 35, g: 112, b: 207 },
  loadingDiff: 40,
  loadingCards: 5,
  setButtonSamples: [
    { x: 410, y: 1600 },
    { x: 440, y: 1720 },
    { x: 540, y: 1720 },
    { x: 640, y: 1720 },
  ],
  setButtonGreyColor: { r: 33, g: 140, b: 190 },
  setButtonGreyDiff: 60,
};
var LevelUpMyTsumCard = {
  gutterX: 450,
  scanFromY: 300,
  scanToY: 1560,
  scanStepY: 3,
  gutterColor: { r: 52, g: 90, b: 144 },
  gutterDiff: 40,
  mergeGapY: 12,
  minRunY: 100,
  cardMinY: 170,
  cardMaxY: 230,
  singleMinTopY: 780,
  singleBarFromTopY: 104,
  lockX: [500, 511],
  lockDy: [0, 6],
  lockColor: { r: 255, g: 255, b: 255 },
  lockDiff: 40,
};
var CollectionSortDialog = {
  buttons: {
    ["releaseDate"]: { x: 316, y: 725 },
    ["favorites"]: { x: 760, y: 725 },
    ["skill"]: { x: 316, y: 953 },
    ["levelLock"]: { x: 760, y: 953 },
    ["dateAcquired"]: { x: 316, y: 1185 },
  },
  selectedSamples: [
    { dx: -120, dy: -55 },
    { dx: 120, dy: -55 },
    { dx: -120, dy: 55 },
    { dx: 120, dy: 55 },
  ],
  selectedColor: { r: 247, g: 174, b: 8 },
  selectedDiff: 50,
  selectedVotes: 3,
  ownedOnly: { x: 165, y: 1370 },
  ownedOnlySamples: [
    { dx: -5, dy: 5 },
    { dx: 0, dy: 10 },
  ],
  ownedOnlyColor: { r: 119, g: 65, b: 41 },
  ownedOnlyDiff: 40,
};
var TsumListPortrait = {
  library: "tsumsCollection.dat",
  icon: { from: { x: 178, y: 368 }, to: { x: 428, y: 618 } },
  minScore: 0.88,
  minMargin: 0.03,
  aloneScore: 0.95,
};
var TsumListName = {
  library: "tsumNames.dat",
  magic: "gap-tsum-names",
  format: "v1",
  band: { x: 480, y: 260, w: 590, h: 190 },
  lo: 200,
  rowOverlap: 0.5,
  w: 48,
  h: 8,
  minScore: 0.85,
  minMargin: 0.1,
};
var TsumListRegions = {
  level: {
    name: "tsum level",
    x: 300,
    y: 672,
    w: 190,
    h: 60,
    lo: [220, 220, 220],
    hi: [255, 255, 255],
    slash: true,
  },
  levelCappedDx: 30,
  skill: {
    name: "tsum skill",
    x: 750,
    y: 672,
    w: 230,
    h: 60,
    lo: [220, 220, 220],
    hi: [255, 255, 255],
    slash: true,
  },
  date: { dx: -80, dy: 58, w: 160, h: 40 },
  skillBar: {
    fromX: 570,
    toX: 946,
    stepX: 2,
    fromY: 732,
    toY: 788,
    stepY: 4,
    zeroX: 583,
    fullX: 946.6,
  },
  skillFill: { rMin: 200, gMin: 110, bMax: 130 },
  dateReads: [
    { scale: 4, lo: 170 },
    { scale: 3, lo: 180 },
    { scale: 2, lo: 180 },
    { scale: 3, lo: 130 },
    { scale: 3, lo: 190 },
  ],
};
var BoxStore = {
  order3: ["premium_plus", "premium", "happiness"],
  order4: ["premium_plus", "premium", "select", "happiness"],
  limitedSlot: 2,
  tabX3: [232, 540, 847],
  tabX4: [141, 406, 673, 938],
  capsuleIcon: [
    { x: 650, y: 1160 },
    { x: 700, y: 1160 },
  ],
  capsuleIconColor: { r: 212, g: 40, b: 54 },
  capsuleIconDiff: 50,
  tabY: 1410,
  tabTapY: 1210,
  rowEnds: [
    { x: 60, y: 1410 },
    { x: 1020, y: 1410 },
  ],
  panelColor: { r: 33, g: 65, b: 107 },
  tabSelectedColor: { r: 231, g: 128, b: 8 },
  tabDiff: 45,
  oneTimeX: 620,
  tenTimeX: 910,
  onlyOneX: 755,
  probeY: 540,
  tapY: 605,
  probeDx: [-70, -25, 25, 70],
  availableColor: { r: 255, g: 204, b: 10 },
  soldOutColor: { r: 56, g: 138, b: 223 },
  buttonDiff: 45,
  buttonVotes: 3,
  revealAdvance: { x: 540, y: 960 },
};
var ScreenSettle = {
  xs: [90, 270, 450, 630, 810, 990],
  ys: [120, 300, 480, 660, 840, 1020, 1200, 1380, 1560, 1740],
  threshold: 40,
  maxMoved: 3,
  leadMs: 250,
  spacingMs: 150,
  maxMs: 2500,
};
var BoardSettle = {
  capture: 64,
  grid: 16,
  maxDiff: 0.03,
  quietReads: 3,
  spacingMs: 50,
  minMs: 500,
  maxMs: 3e3,
};
var NavPlans = {
  FriendPage: {
    times: 2,
    timeout: 1e3,
    holdMs: 3e3,
    settleMaxMs: 2500,
    restMs: 1e3,
    startupWaitMs: 5e3,
    arrive: function () {
      this.isStartupPhase = false;
    },
  },
  GamePlaying: {
    times: 2,
    timeout: 2e3,
    holdMs: 0,
    restMs: 0,
    startupWaitMs: 0,
  },
  TsumsPage: {
    times: 2,
    timeout: 2e3,
    holdMs: 0,
    settleMaxMs: 2500,
    restMs: 0,
    startupWaitMs: 0,
    via: "FriendPage",
  },
  ProfilePage: {
    times: 2,
    timeout: 1e3,
    holdMs: 1e3,
    settleMaxMs: 2e3,
    restMs: 500,
    startupWaitMs: 0,
  },
  MailBox: {
    times: 2,
    timeout: 2e3,
    holdMs: 1e3,
    settleMaxMs: 2500,
    restMs: 500,
    startupWaitMs: 0,
    via: "FriendPage",
  },
  TsumTsumStorePage: {
    times: 2,
    timeout: 2e3,
    holdMs: 0,
    settleMaxMs: 2500,
    restMs: 0,
    startupWaitMs: 0,
    via: "TsumsPage",
  },
};
var AnchorRoutes = {
  tsums: { via: "tsums", to: "TsumsPage", source: "handler" },
  mail: { via: "mail", to: "MailBox", source: "handler" },
  home: { via: "home", to: "ProfilePage", source: "handler" },
  store: { via: "store", to: "TsumTsumStorePage", source: "handler" },
};
var PageRoutes = {
  FriendPage: [{ via: "next", to: "StartPage", source: "handler" }],
  StartPage: [
    { via: "outStart", to: "GamePlaying", source: "handler" },
    { via: "back", to: "FriendPage", source: "declared" },
  ],
  GamePlaying: [{ via: "back", to: "GamePause", source: "declared" }],
  GamePause: [{ via: "next", to: "GamePlaying", source: "handler" }],
  MagicalTime: [{ via: "back", to: "ScorePage", source: "handler" }],
  HighScore: [{ via: "back", to: "ScorePage", source: "handler" }],
  AccountLevelUp: [{ via: "back", to: "ScorePage", source: "handler" }],
  EventMain: [{ via: "back", to: "ScorePage", source: "handler" }],
  EventCardReveal: [{ via: "back", to: "EventGift", source: "handler" }],
  EventGift: [
    { via: "back", to: "EventMain", source: "handler" },
    { via: "back", to: "TsumTsumStorePage", source: "declared" },
  ],
  TsumLevelUp: [{ via: "back", to: "ScorePage", source: "declared" }],
  ScorePage: [
    { via: "next", to: "StartPage", source: "handler" },
    { via: "back", to: "FriendPage", source: "declared" },
  ],
  TsumSortOrder: [{ via: "back", to: "TsumsPage", source: "declared" }],
  RaiseLevelCap: [
    { via: "back", to: "TsumsPage", source: "declared" },
    { via: "next", to: "LevelCapRaised", source: "declared" },
  ],
  LevelCapRaised: [{ via: "back", to: "TsumsPage", source: "declared" }],
  TsumTsumStorePage: [{ via: "back", to: "TsumsPage", source: "declared" }],
  ConfirmPurchasePage: [
    { via: "back", to: "TsumTsumStorePage", source: "declared" },
  ],
  BoxPurchasedPage: [
    { via: "back", to: "TsumTsumStorePage", source: "declared" },
  ],
  BoxPurchaseResult: [
    { via: "back", to: "TsumTsumStorePage", source: "declared" },
  ],
  BoxTenTimeRefused: [
    { via: "back", to: "TsumTsumStorePage", source: "declared" },
  ],
  TsumsPage: [{ via: "back", to: "FriendPage", source: "declared" }],
  ProfilePage: [{ via: "back", to: "FriendPage", source: "declared" }],
  SquarePage: [{ via: "back", source: "declared" }],
  MailBox: [{ via: "back", source: "declared" }],
  Received: [{ via: "back", source: "declared" }],
  ReceiveHeart: [{ via: "back", source: "declared" }],
  ReceiveSkillTicket: [{ via: "back", source: "declared" }],
  ReceivePremiumTicket: [{ via: "back", source: "declared" }],
  GiftHeart: [{ via: "back", source: "declared" }],
  HeartSent: [{ via: "back", source: "declared" }],
  FriendInfo: [{ via: "back", source: "declared" }],
  TodayMission: [{ via: "back", source: "declared" }],
  TodayMissions: [{ via: "back", source: "declared" }],
  TapOpenPage: [{ via: "back", source: "declared" }],
  TapOpenPageDeprecated: [{ via: "back", source: "declared" }],
  OutOfMedals: [{ via: "back", source: "declared" }],
  RubyResetDifficulty: [{ via: "back", source: "declared" }],
  ExtraUpdate: [{ via: "back", source: "declared" }],
  NetworkDisable: [{ via: "back", source: "declared" }],
  NetworkTimeout: [{ via: "back", source: "declared" }],
};
var gLogCatalogues = {};
function logRegisterStrings(tag, strings) {
  gLogCatalogues[tag] = strings;
}
function logStringsFor(tag) {
  const translated = tag !== undefined ? gLogCatalogues[tag] : undefined;
  if (translated === undefined || translated === LogsEn) {
    return LogsEn;
  }
  const merged = {};
  const english = LogsEn;
  for (const key in english) {
    merged[key] = english[key];
  }
  const overlay = translated;
  for (const key in overlay) {
    const sentence = overlay[key];
    if (typeof sentence === "string") {
      merged[key] = sentence;
    }
  }
  return merged;
}
var LogsEn = {
  ["run.start"]: "[TsumTsum] Start",
  ["run.startBusy"]: "[TsumTsum] Previous run still stopping; not starting",
  ["run.stop"]: "[TsumTsum] Stop",
  ["run.stopSlow"]: "[TsumTsum] Task loop still running; letting it finish",
  ["task.loopStopped"]: "TaskController Stop",
  ["task.stoodAside"]: "Round in progress; chore stood aside",
  ["board.recognized"]: "Recognized Tsums",
  ["board.recognitionStart"]: "Start Tsums recognition",
  ["board.recognitionTime"]: "Tsums recognised",
  ["board.pathStart"]: "Start path calculation",
  ["board.pathDone"]: "Calculated path",
  ["board.linkReach"]: "Link reach",
  ["board.scale"]: "Tsum size changed",
  ["board.deadScan"]: "Chain drawn but tsums still standing",
  ["board.chainDrawn"]: "Chain drawn; the game counted",
  ["board.stalled"]: "Board not taking chains; fanning",
  ["bubble.cleared"]: "Clear bubbles",
  ["bubble.generated"]: "Bubble generated",
  ["skill.use"]: "Use skill",
  ["skill.readyAgain"]: "Skill full again; sweeping bubbles and repeating",
  ["skill.stillRunning"]: "Skill still running; not tapping",
  ["skill.tiara.noDream"]: "[Tiara] No thought bubble",
  ["skill.tiara.dimDream"]: "[Tiara] Bubble gone before read",
  ["skill.tiara.busy"]: "[Tiara] Board still moving, firing anyway",
  ["skill.tiara.dream"]: "[Tiara] Bubble shows",
  ["skill.tiara.picked"]: "[Tiara] Tapped",
  ["skill.tiara.unsure"]: "[Tiara] No confident match, stopping",
  ["skill.formalBeast.modeStart"]:
    "[Formal Beast] Twin gauge up; levelling halves",
  ["skill.formalBeast.modeEnd"]: "[Formal Beast] Twin gauge gone",
  ["skill.elsa.done"]: "[Coronation Elsa] Freeze window closed",
  ["skill.elsa.roundOver"]: "[Coronation Elsa] Round ended inside the window",
  ["skill.gaston.clear"]: "[Gaston] Leftovers cleared",
  ["skill.gaston.done"]: "[Gaston] Window closed",
  ["skill.gaston.pass"]: "[Gaston] Chain drawn",
  ["skill.rapunzel.done"]: "[Rapunzel+] Mixed-colour chain drawn",
  ["skill.lorcanaAurora.done"]: "[Lorcana Aurora] Bubble chain drawn",
  ["skill.lorcanaAurora.noChain"]:
    "[Lorcana Aurora] No bubbles to chain; skill wasted",
  ["skill.lorcanaAurora.stayed"]:
    "[Lorcana Aurora] Bubbles stayed; chain not taken",
  ["skill.lorcanaAurora.swept"]: "[Lorcana Aurora] Bubbles popped in place",
  ["skill.nbc.oogie"]: "[NBC Set] Oogie Boogie up; holding for his dice",
  ["skill.nbc.dice"]: "[NBC Set] Dice read",
  ["skill.nbc.diceUnread"]: "[NBC Set] Dice not read",
  ["play.gameStart"]: "Game Start",
  ["play.gamingFast"]: "Playing",
  ["play.gameOver"]: "Game Over",
  ["play.confirmingGameOver"]: "Unknown screen; confirming game over",
  ["play.checkBonusItems"]: "Check bonus items",
  ["play.roundDelayStarted"]: "Waiting before the next round",
  ["play.roundDelayOver"]: "Wait over; next round",
  ["play.roundDelaySkipped"]: "Wait cut short; next round",
  ["play.roundTimeUp"]: "Round hit Max Round Duration",
  ["play.gamesLimitReached"]: "Played the set number of games",
  ["play.roundCoasting"]: "Still waiting for the round to end",
  ["tsums.detected"]: "MyTsum read from the settings page",
  ["tsums.identified"]: "MyTsum identified",
  ["tsums.unidentified"]: "Selected tsum unknown; round recorded without one",
  ["tsums.unreadable"]: "Pre-round tsum icon unreadable",
  ["tsums.noLibrary"]: "Tsum library missing; rounds recorded without a tsum",
  ["tsums.staleTemplate"]: "Tsum library mismatches this release; ignored",
  ["tsums.noBoardColors"]:
    "No board colours in tsum library; sampling skill button",
  ["lorcana.transformed"]: "[Lorcana] Transformed",
  ["lorcana.untransformed"]: "[Lorcana] Gauge ring back; not transformed",
  ["fever.start"]: "[Fever] Fever time",
  ["fever.end"]: "[Fever] Fever over",
  ["screen.detect"]: "Detecting screen",
  ["screen.calculateSize"]: "Calculating screen size",
  ["screen.offset"]: "Screen offset and size",
  ["app.start"]: "Start TsumTsum app",
  ["page.current"]: "Current page",
  ["page.friends"]: "Friends page",
  ["page.tsums"]: "Tsum collection page",
  ["gifts.receiveAll"]: "Receive all gifts",
  ["gifts.receiveOneByOne"]: "Receive gift one by one",
  ["gifts.receiveAgain"]: "Receive gift again",
  ["gifts.allReceived"]: "All gifts received",
  ["gifts.completed"]: "Receiving gifts completed",
  ["gifts.checkUnreceived"]: "Check unreceived gift",
  ["gifts.receiveOne.skippedOnly"]: "Only skipped mail left in mailbox",
  ["hearts.readRecords"]: "Reading records",
  ["hearts.saveRecords"]: "Saving records",
  ["hearts.sendStart"]: "Start sending hearts",
  ["hearts.sendDone"]: "Finished sending hearts",
  ["hearts.screenful"]: "Hearts sent from this page",
  ["hearts.listEnd"]: "End of ranking",
  ["hearts.zeroScore"]: "Reached friends with no score",
  ["hearts.timeUp"]: "Time's up",
  ["report.saved"]: "Report saved",
  ["report.failed"]: "Report not saved",
  ["walk.start"]: "Walkthrough recording: drive the game yourself",
  ["walk.page"]: "Screen recorded",
  ["walk.tap"]: "Tap recorded",
  ["walk.done"]: "Walkthrough recorded",
  ["unlock.nowQueued"]: "Raising level caps next loop turn",
  ["unlock.nowRefused"]: "Not raising level caps now",
  ["unlock.nowWaiting"]: "Round in progress; raising level caps after",
  ["unlock.nowYielded"]: "Yielding to level-cap sweep",
  ["unlock.start"]: "Looking for capped Tsums",
  ["unlock.raised"]: "Raised a Tsum's level cap",
  ["unlock.nextPage"]: "No capped Tsums on this page; next collection page",
  ["unlock.sortFailed"]: "Could not re-sort the collection",
  ["unlock.sortRestored"]: "Collection order restored",
  ["unlock.raiseNotConfirmed"]: "Level cap not raised; out of coins?",
  ["unlock.retrying"]: "Raise failed; retaking collection page",
  ["unlock.end"]: "Level-cap raising done",
  ["unlock.myTsum.capped"]: "MyTsum is at its level cap",
  ["unlock.myTsum.start"]: "Raising the MyTsum's level cap",
  ["unlock.myTsum.notSelected"]:
    "Collection is not showing the MyTsum; not raising",
  ["unlock.myTsum.backoff"]: "MyTsum raise failed; trying again later",
  ["unlock.myTsum.end"]: "MyTsum level-cap raise done",
  ["box.nowQueued"]: "Buying boxes next loop turn",
  ["box.nowRefused"]: "Not buying boxes now",
  ["box.nowWaiting"]: "Round in progress; buying boxes after",
  ["box.start"]: "Going to the store for boxes",
  ["box.storeLoading"]: "Store boxes did not load",
  ["box.notOffered"]: "Box not on sale today",
  ["box.tabNotTaken"]: "Store would not open that box",
  ["box.buying"]: "Buying a box",
  ["box.bought"]: "Bought a box",
  ["box.soldOut"]: "Box sold out",
  ["box.noCoins"]: "Not enough Coins; cancelled, no Rubies spent",
  ["box.tenRefused"]: "Store refused a 10-Time purchase; box almost sold out",
  ["box.toastStuck"]: "10-Time refusal would not close",
  ["box.dialogMissing"]: "Purchase confirmation missing",
  ["box.retrying"]: "Purchase failed; retaking store page",
  ["box.revealsStuck"]: "Box reveals stuck",
  ["box.purchaseLimit"]: "Purchase limit reached",
  ["box.end"]: "Box buying done",
  ["tsumList.nowQueued"]: "Exporting the Tsum list next loop turn",
  ["tsumList.nowRefused"]: "Not exporting the Tsum list now",
  ["tsumList.nowWaiting"]: "Round in progress; exporting the Tsum list after",
  ["tsumList.start"]: "Exporting the Tsum list",
  ["tsumList.pageRead"]: "Collection page read",
  ["tsumList.unnamed"]: "Could not name a Tsum; saved its portrait",
  ["tsumList.end"]: "Tsum list exported",
};
logRegisterStrings("en-US", LogsEn);
var LogsZhTw = {
  ["run.start"]: "[TsumTsum] 啟動",
  ["run.startBusy"]: "[TsumTsum] 上次執行尚未停止，不重複啟動",
  ["run.stop"]: "[TsumTsum] 停止",
  ["run.stopSlow"]: "[TsumTsum] 任務迴圈尚未結束，等待中",
  ["task.loopStopped"]: "TaskController 停止",
  ["task.stoodAside"]: "本局進行中，例行工作先讓開",
  ["board.recognized"]: "成功辨識 Tsums",
  ["board.recognitionStart"]: "開始辨識 Tsums",
  ["board.recognitionTime"]: "Tsums 辨識完成",
  ["board.pathStart"]: "開始計算路徑",
  ["board.pathDone"]: "成功計算路徑",
  ["board.linkReach"]: "連線距離",
  ["board.scale"]: "Tsum 大小改變",
  ["board.deadScan"]: "已連線但 Tsum 仍在原位",
  ["board.chainDrawn"]: "已連線；遊戲計數",
  ["board.stalled"]: "盤面無法連線，改用風扇",
  ["bubble.cleared"]: "清除泡泡",
  ["bubble.generated"]: "產生泡泡",
  ["skill.use"]: "使用技能",
  ["skill.readyAgain"]: "技能再次集滿，清泡泡後再發動",
  ["skill.stillRunning"]: "技能仍在發動中，暫不點擊",
  ["skill.tiara.noDream"]: "[皇冠米妮] 沒有想像泡泡",
  ["skill.tiara.dimDream"]: "[皇冠米妮] 泡泡讀取前已消失",
  ["skill.tiara.busy"]: "[皇冠米妮] 畫面仍在變動，仍然發動",
  ["skill.tiara.dream"]: "[皇冠米妮] 泡泡顯示",
  ["skill.tiara.picked"]: "[皇冠米妮] 點擊",
  ["skill.tiara.unsure"]: "[皇冠米妮] 沒有禮物符合，停止",
  ["skill.formalBeast.modeStart"]: "[禮服野獸] 雙量表出現，維持平衡",
  ["skill.formalBeast.modeEnd"]: "[禮服野獸] 雙量表結束",
  ["skill.elsa.done"]: "[加冕日艾莎] 冰凍時間結束",
  ["skill.elsa.roundOver"]: "[加冕日艾莎] 回合在冰凍時間內結束",
  ["skill.gaston.clear"]: "[加斯頓] 已清除其他 Tsum",
  ["skill.gaston.done"]: "[加斯頓] 時間結束",
  ["skill.gaston.pass"]: "[加斯頓] 已連線",
  ["skill.rapunzel.done"]: "[樂佩+] 已連出混色連線",
  ["skill.lorcanaAurora.done"]: "[Lorcana 奧蘿拉] 已連出泡泡連線",
  ["skill.lorcanaAurora.noChain"]: "[Lorcana 奧蘿拉] 沒有泡泡可連，技能浪費",
  ["skill.lorcanaAurora.stayed"]: "[Lorcana 奧蘿拉] 泡泡還在，連線未被接受",
  ["skill.lorcanaAurora.swept"]: "[Lorcana 奧蘿拉] 已就地點破泡泡",
  ["skill.nbc.oogie"]: "[聖誕夜驚魂套組] 歐吉布吉出現，等待骰子",
  ["skill.nbc.dice"]: "[聖誕夜驚魂套組] 已讀取骰子",
  ["skill.nbc.diceUnread"]: "[聖誕夜驚魂套組] 無法讀取骰子",
  ["play.gameStart"]: "遊戲開始",
  ["play.gamingFast"]: "遊戲中",
  ["play.gameOver"]: "遊戲結束",
  ["play.confirmingGameOver"]: "畫面無法辨識，確認是否結束",
  ["play.checkBonusItems"]: "檢查道具",
  ["play.roundDelayStarted"]: "下一局前先休息",
  ["play.roundDelayOver"]: "休息結束，下一局",
  ["play.roundDelaySkipped"]: "休息略過，下一局",
  ["play.roundTimeUp"]: "已達單局時間上限",
  ["play.gamesLimitReached"]: "已玩完設定的局數",
  ["play.roundCoasting"]: "仍在等待本局結束",
  ["tsums.detected"]: "從設定頁讀取使用中的 Tsum",
  ["tsums.identified"]: "使用中的 Tsum",
  ["tsums.unidentified"]: "無法辨識 Tsum，本局不記錄",
  ["tsums.unreadable"]: "無法讀取開始畫面的 Tsum 圖示",
  ["tsums.noLibrary"]: "無法載入 Tsum 樣板，不記錄 Tsum",
  ["tsums.staleTemplate"]: "Tsum 樣板版本不符，已略過",
  ["tsums.noBoardColors"]: "樣板無盤面顏色，改讀技能按鈕",
  ["lorcana.transformed"]: "[Lorcana] 已變身",
  ["lorcana.untransformed"]: "[Lorcana] 變身環又出現，尚未變身",
  ["fever.start"]: "[Fever] Fever 時間",
  ["fever.end"]: "[Fever] Fever 結束",
  ["screen.detect"]: "偵測畫面",
  ["screen.calculateSize"]: "計算螢幕大小",
  ["screen.offset"]: "畫面位移與大小",
  ["app.start"]: "啟動 TsumTsum 應用程式",
  ["page.current"]: "目前頁面",
  ["page.friends"]: "朋友頁面",
  ["page.tsums"]: "Tsum 收集頁面",
  ["gifts.receiveAll"]: "接收所有禮物",
  ["gifts.receiveOneByOne"]: "一個一個接收禮物",
  ["gifts.receiveAgain"]: "再接收禮物一次",
  ["gifts.allReceived"]: "已接收所有禮物",
  ["gifts.completed"]: "完成接收禮物",
  ["gifts.checkUnreceived"]: "檢查未接收的禮物",
  ["gifts.receiveOne.skippedOnly"]: "信箱只剩跳過的信件",
  ["hearts.readRecords"]: "讀取紀錄",
  ["hearts.saveRecords"]: "儲存紀錄",
  ["hearts.sendStart"]: "開始送愛心",
  ["hearts.sendDone"]: "送愛心完成",
  ["hearts.screenful"]: "這一頁送出的愛心",
  ["hearts.listEnd"]: "已到排行榜底部",
  ["hearts.zeroScore"]: "已到 0 分的好友",
  ["hearts.timeUp"]: "送心時間結束",
  ["report.saved"]: "已儲存問題回報",
  ["report.failed"]: "無法儲存問題回報",
  ["walk.start"]: "導覽紀錄中，請自行操作遊戲",
  ["walk.page"]: "已紀錄畫面",
  ["walk.tap"]: "已紀錄點擊",
  ["walk.done"]: "導覽紀錄完成",
  ["unlock.nowQueued"]: "下一輪提升等級上限",
  ["unlock.nowRefused"]: "現在無法提升等級上限",
  ["unlock.nowWaiting"]: "本局結束後再提升等級上限",
  ["unlock.nowYielded"]: "先讓給提升等級上限",
  ["unlock.start"]: "尋找已達等級上限的 Tsum",
  ["unlock.raised"]: "已提升 Tsum 等級上限",
  ["unlock.nextPage"]: "此頁沒有達上限的角色，下一頁",
  ["unlock.sortFailed"]: "無法變更收藏排序",
  ["unlock.sortRestored"]: "已恢復收藏排序",
  ["unlock.raiseNotConfirmed"]: "等級上限未提升，金幣不足？",
  ["unlock.retrying"]: "提升失敗，重讀收藏頁面",
  ["unlock.end"]: "提升等級上限完成",
  ["unlock.myTsum.capped"]: "MyTsum 已達等級上限",
  ["unlock.myTsum.start"]: "提升 MyTsum 等級上限",
  ["unlock.myTsum.notSelected"]: "收藏頁面顯示的不是 MyTsum，不提升",
  ["unlock.myTsum.backoff"]: "MyTsum 提升失敗，稍後再試",
  ["unlock.myTsum.end"]: "MyTsum 等級上限提升完成",
};
logRegisterStrings("zh-TW", LogsZhTw);
var LogsJa = {
  ["run.start"]: "[TsumTsum] 開始",
  ["run.startBusy"]: "[TsumTsum] 前回の実行が停止中のため、開始しません",
  ["run.stop"]: "[TsumTsum] 停止",
  ["run.stopSlow"]: "[TsumTsum] タスクループの終了待ち",
  ["task.loopStopped"]: "TaskController 停止",
  ["task.stoodAside"]: "ラウンド中のため、雑務は後回し",
  ["board.recognized"]: "ツムを認識",
  ["board.recognitionStart"]: "ツムの認識を開始",
  ["board.recognitionTime"]: "ツムの認識完了",
  ["board.pathStart"]: "ルート計算を開始",
  ["board.pathDone"]: "ルートを計算",
  ["board.linkReach"]: "つなぐ距離",
  ["board.scale"]: "ツムの大きさが変化",
  ["board.deadScan"]: "チェーンを引いたがツムが残っている",
  ["board.chainDrawn"]: "チェーンを引いた。ゲームが反応",
  ["board.stalled"]: "盤面がチェーンを受け付けないため、ファンを使用",
  ["bubble.cleared"]: "ボムを消去",
  ["bubble.generated"]: "ボム発生",
  ["skill.use"]: "スキルを使用",
  ["skill.readyAgain"]: "スキルが再び満タン。ボムを割ってから再発動",
  ["skill.stillRunning"]: "スキル発動中のため、タップしない",
  ["skill.tiara.noDream"]: "[Tiara] 吹き出しなし",
  ["skill.tiara.dimDream"]: "[Tiara] 読み取る前に吹き出しが消えた",
  ["skill.tiara.busy"]: "[Tiara] 盤面が動いているが発動",
  ["skill.tiara.dream"]: "[Tiara] 吹き出しを表示",
  ["skill.tiara.picked"]: "[Tiara] タップ",
  ["skill.tiara.unsure"]: "[Tiara] 確かな一致なし、停止",
  ["skill.formalBeast.modeStart"]:
    "[Formal Beast] ツインゲージ出現。両方を均等にためる",
  ["skill.formalBeast.modeEnd"]: "[Formal Beast] ツインゲージ終了",
  ["skill.elsa.done"]: "[Coronation Elsa] 凍結時間終了",
  ["skill.elsa.roundOver"]: "[Coronation Elsa] 凍結時間中にラウンド終了",
  ["skill.gaston.clear"]: "[Gaston] 残りのツムを消去",
  ["skill.gaston.done"]: "[Gaston] 時間終了",
  ["skill.gaston.pass"]: "[Gaston] チェーンを引いた",
  ["skill.rapunzel.done"]: "[Rapunzel+] 混色チェーンを引いた",
  ["skill.lorcanaAurora.done"]: "[Lorcana Aurora] ボムのチェーンを引いた",
  ["skill.lorcanaAurora.noChain"]:
    "[Lorcana Aurora] つなぐボムがなく、スキルが無駄に",
  ["skill.lorcanaAurora.stayed"]:
    "[Lorcana Aurora] ボムが残った。チェーンが通らず",
  ["skill.lorcanaAurora.swept"]: "[Lorcana Aurora] ボムをその場で割った",
  ["play.gameStart"]: "ゲーム開始",
  ["play.gamingFast"]: "プレイ中",
  ["play.gameOver"]: "ゲーム終了",
  ["play.confirmingGameOver"]: "不明な画面。ゲーム終了か確認中",
  ["play.checkBonusItems"]: "アイテムを確認",
  ["play.roundDelayStarted"]: "次のラウンドまで待機",
  ["play.roundDelayOver"]: "待機終了。次のラウンドへ",
  ["play.roundDelaySkipped"]: "待機を打ち切り。次のラウンドへ",
  ["play.roundTimeUp"]: "ラウンドの最大時間に到達",
  ["play.gamesLimitReached"]: "設定したゲーム数をプレイしました",
  ["play.roundCoasting"]: "ラウンドの終了待ち",
  ["tsums.detected"]: "設定ページからマイツムを取得",
  ["tsums.identified"]: "マイツムを判定",
  ["tsums.unidentified"]: "選択中のツムが不明。ツムなしで記録",
  ["tsums.unreadable"]: "プレイ開始前のツムアイコンを読み取れない",
  ["tsums.noLibrary"]: "ツムのライブラリがない。ツムなしで記録",
  ["tsums.staleTemplate"]: "ツムのライブラリがこのリリースと不一致のため無視",
  ["tsums.noBoardColors"]:
    "ライブラリに盤面の色がないため、スキルボタンから取得",
  ["lorcana.transformed"]: "[Lorcana] 変身した",
  ["lorcana.untransformed"]: "[Lorcana] ゲージの輪が戻った。変身していない",
  ["fever.start"]: "[Fever] フィーバータイム",
  ["fever.end"]: "[Fever] フィーバー終了",
  ["screen.detect"]: "画面を検出中",
  ["screen.calculateSize"]: "画面サイズを計算中",
  ["screen.offset"]: "画面のオフセットとサイズ",
  ["app.start"]: "ツムツムを起動",
  ["page.current"]: "現在の画面",
  ["page.friends"]: "友だち画面",
  ["page.tsums"]: "ツム一覧画面",
  ["gifts.receiveAll"]: "ギフトを一括受け取り",
  ["gifts.receiveOneByOne"]: "ギフトを1通ずつ受け取り",
  ["gifts.receiveAgain"]: "ギフトを再度受け取り",
  ["gifts.allReceived"]: "すべてのギフトを受け取った",
  ["gifts.completed"]: "ギフトの受け取り完了",
  ["gifts.checkUnreceived"]: "未受け取りのギフトを確認",
  ["gifts.receiveOne.skippedOnly"]: "メールボックスにはスキップしたメールのみ",
  ["hearts.readRecords"]: "記録を読み込み中",
  ["hearts.saveRecords"]: "記録を保存中",
  ["hearts.sendStart"]: "ハート送信を開始",
  ["hearts.sendDone"]: "ハート送信完了",
  ["hearts.screenful"]: "この画面のハートを送信",
  ["hearts.listEnd"]: "ランキングの最後に到達",
  ["hearts.zeroScore"]: "スコアのない友だちに到達",
  ["hearts.timeUp"]: "時間切れ",
  ["report.saved"]: "報告を保存",
  ["report.failed"]: "報告を保存できず",
  ["walk.start"]: "操作を記録中: 自分でゲームを操作してください",
  ["walk.page"]: "画面を記録",
  ["walk.tap"]: "タップを記録",
  ["walk.done"]: "操作の記録完了",
  ["unlock.nowQueued"]: "次のループでレベル上限を解放",
  ["unlock.nowRefused"]: "今はレベル上限を解放しない",
  ["unlock.nowWaiting"]: "ラウンド中のため、終了後にレベル上限を解放",
  ["unlock.nowYielded"]: "レベル上限の解放を優先",
  ["unlock.start"]: "上限に達したツムを探索中",
  ["unlock.raised"]: "ツムのレベル上限を解放",
  ["unlock.nextPage"]: "この画面に上限のツムなし。次のページへ",
  ["unlock.sortFailed"]: "ツム一覧を並べ替えられない",
  ["unlock.sortRestored"]: "ツム一覧の並び順を復元",
  ["unlock.raiseNotConfirmed"]: "レベル上限が解放されない。コイン不足？",
  ["unlock.retrying"]: "解放に失敗。ツム一覧を開き直し",
  ["unlock.end"]: "レベル上限の解放完了",
  ["unlock.myTsum.capped"]: "マイツムがレベル上限",
  ["unlock.myTsum.start"]: "マイツムのレベル上限を解放中",
  ["unlock.myTsum.notSelected"]:
    "ツム一覧にマイツムが表示されていないため、解放しない",
  ["unlock.myTsum.backoff"]: "マイツムの解放に失敗。後で再試行",
  ["unlock.myTsum.end"]: "マイツムのレベル上限の解放完了",
  ["box.nowQueued"]: "次のループでBOXを購入",
  ["box.nowRefused"]: "今はBOXを購入しない",
  ["box.nowWaiting"]: "ラウンド中のため、終了後にBOXを購入",
  ["box.start"]: "ショップへBOXを購入しに行く",
  ["box.storeLoading"]: "ショップのBOXが読み込まれない",
  ["box.notOffered"]: "本日はこのBOXの販売なし",
  ["box.tabNotTaken"]: "ショップでこのBOXを開けない",
  ["box.buying"]: "BOXを購入中",
  ["box.bought"]: "BOXを購入",
  ["box.soldOut"]: "BOX売り切れ",
  ["box.noCoins"]: "コイン不足のためキャンセル。ルビーは未使用",
  ["box.tenRefused"]: "ショップが10連を拒否。BOXはほぼ売り切れ",
  ["box.toastStuck"]: "10連拒否の表示が閉じない",
  ["box.dialogMissing"]: "購入確認が表示されない",
  ["box.retrying"]: "購入に失敗。ショップ画面を開き直し",
  ["box.revealsStuck"]: "BOXの開封演出が止まった",
  ["box.purchaseLimit"]: "購入上限に到達",
  ["box.end"]: "BOX購入完了",
};
logRegisterStrings("ja-JP", LogsJa);
var gLogRunId = "";
var gLogRoundId = 0;
var gLogMessages;
function logSetMessages(messages) {
  gLogMessages = messages;
}
const LogMinSpacingMs = 10;
const LogBurst = 100;
var gLogAllowance = LogBurst;
var gLogLastAt = 0;
var gLogDropped = 0;
const LogRingMax = 300;
var gLogRing = [];
var gLogRingCount = 0;
var gLogRingOnly = false;
function logRingLines() {
  if (gLogRingCount <= LogRingMax) {
    return gLogRing.slice(0, gLogRingCount);
  }
  const at = gLogRingCount % LogRingMax;
  return gLogRing.slice(at).concat(gLogRing.slice(0, at));
}
function logRingClear() {
  gLogRing = [];
  gLogRingCount = 0;
}
function logAllow(now) {
  gLogAllowance =
    now < gLogLastAt
      ? LogBurst
      : Math.min(
          LogBurst,
          gLogAllowance + (now - gLogLastAt) / LogMinSpacingMs,
        );
  gLogLastAt = now;
  if (gLogAllowance < 1) {
    gLogDropped++;
    return false;
  }
  gLogAllowance -= 1;
  return true;
}
function logBeginRun() {
  gLogRunId =
    Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
  gLogRoundId = 0;
  gLogAllowance = LogBurst;
  logRingClear();
}
function logEndRun() {
  gLogRunId = "";
  gLogRoundId = 0;
  gLogMessages = undefined;
}
function logBeginRound() {
  gLogRoundId++;
  return gLogRoundId;
}
function logRoundKey() {
  return gLogRunId + "/" + gLogRoundId;
}
function logComponentOf(event) {
  const dot = event.indexOf(".");
  return dot === -1 ? event : event.substring(0, dot);
}
function logMessageFor(event) {
  const table = gLogMessages !== undefined ? gLogMessages : LogsEn;
  const message = table[event];
  return typeof message === "string" ? message : undefined;
}
function logAddRunContext(record) {
  if (gLogRunId !== "") {
    record.runId = gLogRunId;
  }
  if (gLogRoundId > 0) {
    record.roundId = gLogRoundId;
  }
}
function logAddHeartTally(component, data) {
  if (component !== "hearts") {
    return;
  }
  if (ts === undefined || ts.record === undefined) {
    return;
  }
  const counts = ts.record["hearts_count"];
  if (counts === undefined) {
    return;
  }
  data.heartsReceived = counts.receivedCount;
  data.heartsSent = counts.sentCount;
  if (gTaskController === undefined || gTaskController.tasks === undefined) {
    return;
  }
  const sendTask = gTaskController.tasks["sendHearts"];
  if (sendTask !== undefined) {
    data.heartsSendDueMin =
      sendTask.lastRunTime === 0
        ? 0
        : +(
            (Date.now() - (sendTask.lastRunTime + sendTask.interval)) /
            6e4
          ).toFixed(0);
  }
}
function logEmit(level, event, message, fields) {
  const now = Date.now();
  if (
    !gLogRingOnly &&
    level !== "warn" &&
    level !== "error" &&
    !logAllow(now)
  ) {
    return;
  }
  const component = logComponentOf(event);
  const record = {
    timestamp: new Date(now).toISOString(),
    level,
    component,
    event,
  };
  if (message !== undefined) {
    record.message = message;
  }
  logAddRunContext(record);
  if (gLogDropped > 0) {
    record.dropped = gLogDropped;
    gLogDropped = 0;
  }
  const data = {};
  logAddHeartTally(component, data);
  if (fields !== undefined) {
    for (const key in fields) {
      const value = fields[key];
      const resolved = typeof value === "function" ? value() : value;
      if (resolved !== undefined) {
        data[key] = resolved;
      }
    }
  }
  record.data = data;
  let line;
  try {
    line = JSON.stringify(record);
  } catch (e) {
    level = "error";
    line = JSON.stringify({
      timestamp: record.timestamp,
      level: "error",
      component: "log",
      event: "log.unserializable",
      message: "A log record could not be serialised",
      runId: record.runId,
      data: { failedEvent: record.event, errorText: "" + e },
    });
  }
  gLogRing[gLogRingCount % LogRingMax] = line;
  gLogRingCount++;
  if (gLogRingOnly) {
    return;
  }
  if (level === "debug") {
    console.debug(line);
  } else if (level === "warn") {
    console.warn(line);
  } else if (level === "error") {
    console.error(line);
  } else {
    console.log(line);
  }
  reportOnLogged(event);
}
function logDispatch(level, event, a, b) {
  if (typeof a === "string") {
    logEmit(level, event, a, b);
  } else {
    logEmit(level, event, logMessageFor(event), a);
  }
}
function logInfo(event, a, b) {
  logDispatch("info", event, a, b);
}
function logWarn(event, a, b) {
  logDispatch("warn", event, a, b);
}
function logError(event, a, b) {
  logDispatch("error", event, a, b);
}
function logDebug(event, a, b) {
  if (Config.debugLogs) {
    logDispatch("debug", event, a, b);
    return;
  }
  gLogRingOnly = true;
  try {
    logDispatch("debug", event, a, b);
  } finally {
    gLogRingOnly = false;
  }
}
function getDistance(t1, t2) {
  const dx = t1.x - t2.x;
  const dy = t1.y - t2.y;
  return dx * dx + dy * dy;
}
function buildTsumNeighbors(tsums, maxDistSq) {
  const neighbors = [];
  for (let i = 0; i < tsums.length; i++) {
    neighbors.push([]);
  }
  for (let i = 0; i < tsums.length; i++) {
    for (let j = i + 1; j < tsums.length; j++) {
      if (getDistance(tsums[i], tsums[j]) <= maxDistSq) {
        neighbors[i].push(j);
        neighbors[j].push(i);
      }
    }
  }
  return neighbors;
}
function findTsumComponents(neighbors) {
  const n = neighbors.length;
  const seen = new Array(n);
  for (let i = 0; i < n; i++) {
    seen[i] = false;
  }
  const components = [];
  for (let s = 0; s < n; s++) {
    if (seen[s]) {
      continue;
    }
    const comp = [];
    const stack = [s];
    seen[s] = true;
    while (stack.length > 0) {
      const v = stack.pop();
      comp.push(v);
      const nbrs = neighbors[v];
      for (let k = 0; k < nbrs.length; k++) {
        if (!seen[nbrs[k]]) {
          seen[nbrs[k]] = true;
          stack.push(nbrs[k]);
        }
      }
    }
    components.push(comp);
  }
  return components;
}
function popcount32(x) {
  x = x - ((x >>> 1) & 1431655765);
  x = (x & 858993459) + ((x >>> 2) & 858993459);
  return Math.imul((x + (x >>> 4)) & 252645135, 16843009) >>> 24;
}
const SearchStepBudget = 3e3;
function findLongestTsumPath(neighbors, comp, budget, maxLen, lowFirst) {
  const cap = maxLen === undefined || !(maxLen > 0) ? Infinity : maxLen;
  const n = neighbors.length;
  const visited = new Uint8Array(n);
  const path = [];
  let steps = 0;
  let bestLen = 0;
  let best = [];
  let stop = false;
  const sortedNbrs = new Array(n);
  for (let i = 0; i < n; i++) {
    const arr = neighbors[i].slice();
    arr.sort(function (a, b) {
      return neighbors[a].length - neighbors[b].length;
    });
    sortedNbrs[i] = arr;
  }
  const maskable = n <= 31;
  let visitedMask = 0;
  let dead = null;
  let adjMask = null;
  let stampOf = null;
  let queue = null;
  let stamp = 0;
  function reach(v) {
    if (maskable) {
      if (adjMask === null) {
        adjMask = new Int32Array(n);
        for (let i = 0; i < n; i++) {
          const nbrs = neighbors[i];
          for (let k = 0; k < nbrs.length; k++) {
            adjMask[i] |= 1 << nbrs[k];
          }
        }
      }
      let frontier = adjMask[v] & ~visitedMask;
      let seen = frontier;
      while (frontier !== 0) {
        const bit = frontier & -frontier;
        frontier ^= bit;
        const add = adjMask[31 - Math.clz32(bit)] & ~visitedMask & ~seen;
        seen |= add;
        frontier |= add;
      }
      return popcount32(seen);
    }
    if (stampOf === null || queue === null) {
      stampOf = new Int32Array(n);
      queue = new Int32Array(n);
    }
    stamp++;
    let head = 0;
    let tail = 0;
    const nbrs = neighbors[v];
    for (let k = 0; k < nbrs.length; k++) {
      const u = nbrs[k];
      if (visited[u] === 0) {
        stampOf[u] = stamp;
        queue[tail++] = u;
      }
    }
    while (head < tail) {
      const wn = neighbors[queue[head++]];
      for (let k = 0; k < wn.length; k++) {
        const u = wn[k];
        if (visited[u] === 0 && stampOf[u] !== stamp) {
          stampOf[u] = stamp;
          queue[tail++] = u;
        }
      }
    }
    return tail;
  }
  function dfs(v) {
    steps++;
    visited[v] = 1;
    if (maskable) {
      visitedMask |= 1 << v;
    }
    path.push(v);
    let fresh = false;
    if (path.length > bestLen) {
      bestLen = path.length;
      best = path.slice();
      fresh = true;
      if (bestLen >= cap) {
        stop = true;
      }
    }
    if (!stop && steps >= budget) {
      stop = true;
    }
    if (!stop) {
      const key = maskable ? visitedMask * 32 + v : 0;
      if (fresh || dead === null || !dead.has(key)) {
        if (fresh || path.length + reach(v) > bestLen) {
          const nbrs = sortedNbrs[v];
          for (let k = 0; k < nbrs.length; k++) {
            const u = nbrs[k];
            if (visited[u] === 0) {
              dfs(u);
              if (stop) {
                break;
              }
            }
          }
        }
        if (maskable && !stop) {
          if (dead === null) {
            dead = new Set();
          }
          dead.add(key);
        }
      }
    }
    path.pop();
    visited[v] = 0;
    if (maskable) {
      visitedMask &= ~(1 << v);
    }
  }
  const starts = comp.slice();
  starts.sort(function (a, b) {
    const byDegree = neighbors[a].length - neighbors[b].length;
    if (byDegree !== 0 || !lowFirst) {
      return byDegree;
    }
    return lowFirst[b].y - lowFirst[a].y;
  });
  for (let s = 0; s < starts.length && !stop; s++) {
    if (bestLen >= comp.length) {
      break;
    }
    dfs(starts[s]);
  }
  return { path: best, startIdx: best.length > 0 ? best[0] : -1 };
}
function calculatePaths(
  board,
  myTsumIdx,
  prioritizeMyTsum,
  maxChain,
  lowFirst,
) {
  const startTime = Date.now();
  const groups = {};
  for (const t in board) {
    const tsum = board[t];
    if (groups[tsum.tsumIdx] === undefined) {
      groups[tsum.tsumIdx] = [];
    }
    groups[tsum.tsumIdx].push(tsum);
  }
  const threshold = tsumSpan() * Config.linkReach;
  const maxDistSq = threshold * threshold;
  const paths = [];
  const cap = typeof maxChain === "number" ? maxChain : Config.maxChain;
  const maxLen = cap > 0 ? cap : Infinity;
  for (const tsumIdx in groups) {
    const group = groups[tsumIdx];
    if (group.length < 3) {
      continue;
    }
    const neighbors = buildTsumNeighbors(group, maxDistSq);
    const components = findTsumComponents(neighbors);
    for (let c = 0; c < components.length; c++) {
      const comp = components[c];
      if (comp.length < 3) {
        continue;
      }
      const best = findLongestTsumPath(
        neighbors,
        comp,
        SearchStepBudget,
        maxLen,
        lowFirst ? group : undefined,
      );
      const bestIndices = best.path;
      if (bestIndices.length >= 3) {
        const pathPoints = [];
        for (let p = 0; p < bestIndices.length; p++) {
          pathPoints.push(group[bestIndices[p]]);
        }
        pathPoints.tsumIdx = +tsumIdx;
        pathPoints.startY = group[best.startIdx].y;
        paths.push(pathPoints);
      }
    }
  }
  paths.sort(function (a, b) {
    if (prioritizeMyTsum) {
      const aMy = myTsumIdx >= 0 && a.tsumIdx === myTsumIdx;
      const bMy = myTsumIdx >= 0 && b.tsumIdx === myTsumIdx;
      if (aMy !== bMy) {
        return aMy ? -1 : 1;
      }
    }
    if (a.length < b.length) {
      return 1;
    }
    return -1;
  });
  logDebug("board.pathDone", {
    paths: paths.length,
    durationMs: Date.now() - startTime,
    chainLengths: function () {
      const lens = [];
      for (let i = 0; i < paths.length; i++) {
        lens.push(paths[i].length);
      }
      return lens;
    },
  });
  return paths;
}
function boardStillHolds(board, chain, tolerance) {
  const maxDistSq = tolerance * tolerance;
  let held = 0;
  for (let i = 0; i < chain.length; i++) {
    for (let j = 0; j < board.length; j++) {
      const dx = board[j].x - chain[i].x;
      const dy = board[j].y - chain[i].y;
      if (dx * dx + dy * dy <= maxDistSq) {
        held++;
        break;
      }
    }
  }
  return held;
}
function findChainAtTouch(board, touchX, touchY) {
  if (!board || board.length === 0) {
    return null;
  }
  let nearestAllIdx = -1;
  let nearestAllDistSq = Infinity;
  const maxTouchDistSq = tsumSpan() * 1.15 * (tsumSpan() * 1.15);
  for (let i = 0; i < board.length; i++) {
    const dx = board[i].x - touchX;
    const dy = board[i].y - touchY;
    const d = dx * dx + dy * dy;
    if (d < nearestAllDistSq) {
      nearestAllDistSq = d;
      nearestAllIdx = i;
    }
  }
  if (nearestAllIdx === -1 || nearestAllDistSq > maxTouchDistSq) {
    return null;
  }
  const tsumIdx = board[nearestAllIdx].tsumIdx;
  const group = [];
  let nearestInGroup = -1;
  for (let i = 0; i < board.length; i++) {
    if (board[i].tsumIdx === tsumIdx) {
      if (i === nearestAllIdx) {
        nearestInGroup = group.length;
      }
      group.push(board[i]);
    }
  }
  if (group.length < 3 || nearestInGroup === -1) {
    return null;
  }
  const threshold = tsumSpan() * Config.linkReach;
  const maxDistSq = threshold * threshold;
  const neighbors = buildTsumNeighbors(group, maxDistSq);
  const n = group.length;
  const seen = new Array(n);
  for (let i = 0; i < n; i++) {
    seen[i] = false;
  }
  const queue = [nearestInGroup];
  seen[nearestInGroup] = true;
  const comp = [];
  while (queue.length > 0) {
    const v = queue.shift();
    comp.push(v);
    const nbrs = neighbors[v];
    for (let k = 0; k < nbrs.length; k++) {
      if (!seen[nbrs[k]]) {
        seen[nbrs[k]] = true;
        queue.push(nbrs[k]);
      }
    }
  }
  if (comp.length < 3) {
    return null;
  }
  const bestIndices = findLongestTsumPath(
    neighbors,
    comp,
    SearchStepBudget,
    Infinity,
  ).path;
  if (bestIndices.length < 3) {
    return null;
  }
  const pathPoints = [];
  for (let p = 0; p < bestIndices.length; p++) {
    pathPoints.push(group[bestIndices[p]]);
  }
  pathPoints.tsumIdx = +tsumIdx;
  return pathPoints;
}
function buildBoardGray(img) {
  const tmpImg = clone(img);
  let grayImg = null;
  try {
    grayImg = bgrToGray(tmpImg);
    smooth(grayImg, 2, 9);
    const out = grayImg;
    grayImg = null;
    return out;
  } finally {
    releaseImage(tmpImg);
    if (grayImg !== null) {
      releaseImage(grayImg);
    }
  }
}
function findGameBubbles(grayImg, tsums) {
  const cfg = GameBubbleConfig;
  const found = houghCircles(
    grayImg,
    3,
    1,
    scaledPx(cfg.minDist),
    cfg.param1,
    cfg.param2,
    scaledPx(cfg.minRadius),
    scaledPx(cfg.maxRadius),
  );
  const out = [];
  for (const k in found) {
    const b = found[k];
    const bubble = { x: b.x, y: b.y, r: b.radius };
    if (tsums) {
      const reach = b.radius + cfg.blastReach * tsumSpan();
      let near = 0;
      for (let i = 0; i < tsums.length; i++) {
        const dx = tsums[i].x - b.x;
        const dy = tsums[i].y - b.y;
        if (dx * dx + dy * dy <= reach * reach) {
          near++;
        }
      }
      bubble.near = near;
    }
    out.push(bubble);
  }
  return out;
}
const LocalSampleBlur = 5;
const TsumColorBlur = 22;
var TsumCircle = {
  dp: 1,
  minDist: 22,
  param1: 20,
  param2: 10,
  minRadius: 8,
  maxRadius: 14,
};
function scaledPx(px) {
  return Math.max(1, Math.round(px * Config.boardScale));
}
function tsumSpan() {
  return Config.tsumWidth * Config.boardScale;
}
var BoardScaleRead = {
  method: 4,
  minDist: 8,
  param1: 60,
  param2: 0.6,
  minRadius: 5,
  maxRadius: 15,
  minCircles: 25,
  minRadiusCircles: 8,
  radiusPerWidth: 0.45,
};
function readBoardScale(grayImg, sparse) {
  const c = BoardScaleRead;
  const found = houghCircles(
    grayImg,
    c.method,
    1,
    c.minDist,
    c.param1,
    c.param2,
    c.minRadius,
    c.maxRadius,
  );
  if (found.length < (sparse ? c.minRadiusCircles : c.minCircles)) {
    return null;
  }
  if (found.length < c.minCircles) {
    const radii = found.map(function (f) {
      return f.radius;
    });
    return skillMedian(radii) / (c.radiusPerWidth * Config.tsumWidth);
  }
  const gaps = [];
  for (let i = 0; i < found.length; i++) {
    let best = Infinity;
    for (let j = 0; j < found.length; j++) {
      if (i === j) {
        continue;
      }
      const dx = found[i].x - found[j].x;
      const dy = found[i].y - found[j].y;
      const d = dx * dx + dy * dy;
      if (d < best) {
        best = d;
      }
    }
    gaps.push(Math.sqrt(best));
  }
  gaps.sort(function (a, b) {
    return a - b;
  });
  return gaps[gaps.length >> 1] / Config.tsumWidth;
}
function findTsumCount(grayImg) {
  const c = TsumCircle;
  return houghCircles(
    grayImg,
    3,
    c.dp,
    scaledPx(c.minDist),
    c.param1,
    c.param2,
    scaledPx(c.minRadius),
    scaledPx(c.maxRadius),
  ).length;
}
function findTsums(img, grayImg) {
  const hsvImg = clone(img);
  let localImg = null;
  let debugImg = null;
  try {
    const minRadius = scaledPx(TsumCircle.minRadius);
    const points = houghCircles(
      grayImg,
      3,
      TsumCircle.dp,
      scaledPx(TsumCircle.minDist),
      TsumCircle.param1,
      TsumCircle.param2,
      minRadius,
      scaledPx(TsumCircle.maxRadius),
    );
    if (ts.debug) {
      debugImg = clone(img);
      for (let d = 0; d < points.length; d++) {
        const pt = points[d];
        drawCircle(debugImg, pt.x, pt.y, minRadius, 255, 0, 0, 1);
      }
      saveImage(
        debugImg,
        ts.storagePath + "/tmp/" + ts.runTimes + "-detectedHoughCircles.jpg",
      );
      releaseImage(debugImg);
      debugImg = null;
    }
    smooth(hsvImg, 1, scaledPx(skillColorBlur(ts)));
    convertColor(hsvImg, 40);
    const CrossPoints = 5;
    const pts = [];
    for (let k = 0; k < points.length; k++) {
      const p = points[k];
      pts.push({ x: p.x, y: p.y });
      pts.push({ x: p.x - 1 >= 0 ? p.x - 1 : p.x, y: p.y });
      pts.push({ x: p.x + 1 < Config.screenResize ? p.x + 1 : p.x, y: p.y });
      pts.push({ x: p.x, y: p.y - 1 >= 0 ? p.y - 1 : p.y });
      pts.push({ x: p.x, y: p.y + 1 < Config.screenResize ? p.y + 1 : p.y });
    }
    const samples = pts.length > 0 ? getImageColors(hsvImg, pts) : [];
    localImg = clone(img);
    smooth(localImg, 1, scaledPx(LocalSampleBlur));
    convertColor(localImg, 40);
    const locals = pts.length > 0 ? getImageColors(localImg, pts) : [];
    const textures = readTextures(grayImg, points);
    const results = [];
    for (let k = 0; k < points.length; k++) {
      const p = points[k];
      const base = k * CrossPoints;
      let sumb = 0,
        sumg = 0,
        sumr = 0;
      let lb = 0,
        lg = 0,
        lr = 0;
      for (let s = 0; s < CrossPoints; s++) {
        const c = samples[base + s];
        sumb += c.b;
        sumg += c.g;
        sumr += c.r;
        const l = locals[base + s];
        lb += l.b;
        lg += l.g;
        lr += l.r;
      }
      const c = chromaFeature({
        b: sumb / CrossPoints,
        g: sumg / CrossPoints,
        r: sumr / CrossPoints,
      });
      results.push({
        x: p.x,
        y: p.y,
        z: p.radius,
        b: c.b,
        g: c.g,
        r: c.r,
        contrast: textures[k].contrast,
        peak: textures[k].peak,
        local: {
          b: lb / CrossPoints,
          g: lg / CrossPoints,
          r: lr / CrossPoints,
        },
      });
    }
    if (ts.debug) {
      saveImage(hsvImg, ts.storagePath + "/tmp/" + ts.runTimes + "-hsvImg.jpg");
    }
    return results;
  } finally {
    if (debugImg != null) {
      releaseImage(debugImg);
    }
    if (localImg != null) {
      releaseImage(localImg);
    }
    releaseImage(hsvImg);
  }
}
const ChromaValueWeight = 0.5;
const ChromaMergeDistance = 40;
const TextureContrastWeight = 2;
const TexturePeakWeight = 2;
const TextureGateFull = 20;
const TextureGateOff = 35;
const TextureDisc = (function () {
  const disc = [{ x: 0, y: 0 }];
  const rings = [
    [3, 8],
    [6, 12],
    [8, 16],
    [10, 20],
  ];
  for (let r = 0; r < rings.length; r++) {
    const radius = rings[r][0],
      count = rings[r][1];
    for (let k = 0; k < count; k++) {
      const a = (2 * Math.PI * k) / count;
      disc.push({
        x: Math.round(radius * Math.cos(a)),
        y: Math.round(radius * Math.sin(a)),
      });
    }
  }
  return disc;
})();
function readTextures(grayImg, circles) {
  const DiscPoints = TextureDisc.length;
  const edge = Config.screenResize - 1;
  const s = Config.boardScale;
  const pts = [];
  for (let k = 0; k < circles.length; k++) {
    const p = circles[k];
    for (let d = 0; d < DiscPoints; d++) {
      const x = p.x + Math.round(TextureDisc[d].x * s);
      const y = p.y + Math.round(TextureDisc[d].y * s);
      pts.push({
        x: x < 0 ? 0 : x > edge ? edge : x,
        y: y < 0 ? 0 : y > edge ? edge : y,
      });
    }
  }
  const grays = pts.length > 0 ? getImageColors(grayImg, pts) : [];
  const out = [];
  for (let k = 0; k < circles.length; k++) {
    const base = k * DiscPoints;
    let sum = 0,
      sumSq = 0,
      peak = 0;
    for (let d = 0; d < DiscPoints; d++) {
      const v = grays[base + d].r;
      sum += v;
      sumSq += v * v;
      if (v > peak) {
        peak = v;
      }
    }
    const mean = sum / DiscPoints;
    const variance = sumSq / DiscPoints - mean * mean;
    out.push({ contrast: variance > 0 ? Math.sqrt(variance) : 0, peak });
  }
  return out;
}
function textureGate(c) {
  const radius = Math.sqrt(c.b * c.b + c.g * c.g);
  if (radius <= TextureGateFull) {
    return 1;
  }
  if (radius >= TextureGateOff) {
    return 0;
  }
  return (TextureGateOff - radius) / (TextureGateOff - TextureGateFull);
}
function chromaFeature(hsv) {
  const a = hsv.b * (Math.PI / 90);
  return {
    b: hsv.g * Math.cos(a),
    g: hsv.g * Math.sin(a),
    r: ChromaValueWeight * hsv.r,
  };
}
function chromaToHsv(c) {
  let h = Math.atan2(c.g, c.b) * (90 / Math.PI);
  if (h < 0) {
    h += 180;
  }
  return {
    b: h,
    g: Math.sqrt(c.b * c.b + c.g * c.g),
    r: c.r / ChromaValueWeight,
  };
}
function distance3D(p1, p2) {
  const db = p1.b - p2.b,
    dg = p1.g - p2.g,
    dr = p1.r - p2.r;
  let d2 = db * db + dg * dg + dr * dr;
  if (
    p1.contrast !== undefined &&
    p1.peak !== undefined &&
    p2.contrast !== undefined &&
    p2.peak !== undefined
  ) {
    const gate = textureGate(p1) * textureGate(p2);
    if (gate > 0) {
      const dc = TextureContrastWeight * (p1.contrast - p2.contrast);
      const dp = TexturePeakWeight * (p1.peak - p2.peak);
      d2 += gate * (dc * dc + dp * dp);
    }
  }
  return Math.sqrt(d2);
}
function clusterOf(points) {
  const c = {
    sumb: 0,
    sumg: 0,
    sumr: 0,
    sumContrast: 0,
    sumPeak: 0,
    b: 0,
    g: 0,
    r: 0,
    contrast: 0,
    peak: 0,
    points,
  };
  for (let i = 0; i < points.length; i++) {
    clusterAdd(c, points[i], i + 1);
  }
  return c;
}
function clusterAdd(c, p, count) {
  c.sumb += p.b;
  c.sumg += p.g;
  c.sumr += p.r;
  c.sumContrast += p.contrast !== undefined ? p.contrast : 0;
  c.sumPeak += p.peak !== undefined ? p.peak : 0;
  c.b = c.sumb / count;
  c.g = c.sumg / count;
  c.r = c.sumr / count;
  c.contrast = c.sumContrast / count;
  c.peak = c.sumPeak / count;
}
function classifyTsums(points) {
  if (!Array.isArray(points) || points.length === 0) {
    return [];
  }
  const clusters = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    let bestCluster = null;
    let minDistance = Infinity;
    for (let j = 0; j < clusters.length; j++) {
      const cluster = clusters[j];
      const d = distance3D(cluster, p);
      if (d < ChromaMergeDistance && d < minDistance) {
        minDistance = d;
        bestCluster = cluster;
      }
    }
    if (bestCluster) {
      bestCluster.points.push(p);
      clusterAdd(bestCluster, p, bestCluster.points.length);
    } else {
      clusters.push(clusterOf([p]));
    }
  }
  return clusters;
}
function detectOffsetYInGame() {
  const img = getScreenshot();
  try {
    const size = getImageSize(img);
    const centerY = Math.floor(size.height / 2);
    let topBlackY = 0;
    let y;
    let color;
    for (y = centerY; y >= 0; y--) {
      color = getImageColor(img, size.width * 0.9, y);
      if (isSameColor({ r: 0, g: 0, b: 0 }, color, 6)) {
        topBlackY = y;
        break;
      }
    }
    let bottomBlackY = size.height;
    for (y = centerY; y < size.height; y++) {
      color = getImageColor(img, size.width * 0.9, y);
      if (isSameColor({ r: 0, g: 0, b: 0 }, color, 6)) {
        bottomBlackY = y;
        break;
      }
    }
    logInfo(
      "screen.detectOffset",
      "Detected the game area inside the device screen",
      {
        deviceWidth: size.width,
        deviceHeight: size.height,
        topBlackY,
        bottomBlackY,
        screenHeight: bottomBlackY - topBlackY + 1,
      },
    );
    return -topBlackY;
  } finally {
    releaseImage(img);
  }
}
const PageBaselineFps = 60;
const PageSweepSpacingMs = 100;
const NavHoldLooks = 2;
var PageCategoryPriority = {
  observe: 100,
  record: 80,
  guard: 60,
  dismiss: 40,
  navigate: 20,
  notify: 10,
};
var PageCategoryOrder = [
  "observe",
  "record",
  "guard",
  "dismiss",
  "navigate",
  "notify",
];
var PageCategoryPurpose = {
  observe:
    "Read-only state updates derived from the page itself. No taps and no " +
    "expensive captures -- these describe the frame the recorders are about to measure, " +
    "and they are the only band guaranteed to run whatever else the queue decides.",
  record:
    "Measurements and captures that are only valid while the screen is untouched: " +
    "round statistics, corpus frames, debug shots. Everything below this line may tap.",
  guard:
    "Anything that is not a game screen at all (native dialogs, the root warning) " +
    "is handled here, before the rest of the queue is allowed to act on what it sees.",
  dismiss:
    "Close the interruptions that stand between the script and where it is " +
    "going -- offers, popups, error panels.",
  navigate:
    "Move the app toward the goal the look was made with. Silent when the caller " +
    "gave none -- every look outside navigate() -- and never on the goal page itself, " +
    "so nothing can tap the script off its destination.",
  notify:
    "Logging and progress bookkeeping. Nothing here changes what is " +
    "on screen or what anything else decides -- which is why this band runs even when " +
    "something above it has acted: it is recording what was seen, not acting on it.",
};
function subscriptionTakes(steps) {
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (step.do === "tap") {
      return step.anchor;
    }
    if (step.do === "tapAt") {
      return step.name;
    }
  }
  return undefined;
}
function betterPageMatch(a, b) {
  if (a.probes !== b.probes) {
    return a.probes > b.probes;
  }
  return a.score > b.score;
}
function comparePageSubscriptions(a, b) {
  const pa = PageCategoryPriority[a.category];
  const pb = PageCategoryPriority[b.category];
  if (pa !== pb) {
    return pb - pa;
  }
  const oa = a.order || 0;
  const ob = b.order || 0;
  if (oa !== ob) {
    return ob - oa;
  }
  return a.index - b.index;
}
var gPageSets = {};
function pageSet(name, build) {
  let out = gPageSets[name];
  if (out === undefined) {
    out = build();
    gPageSets[name] = out;
  }
  return out;
}
function allPages() {
  return pageSet("all", function () {
    return Object.keys(PageProfiles);
  });
}
function pagesOfKind(kind) {
  return pageSet("kind:" + kind, function () {
    return allPages().filter(function (page) {
      return PageProfiles[page].kind === kind;
    });
  });
}
function pagesWithRole(role) {
  return pageSet("role:" + role, function () {
    return allPages().filter(function (page) {
      const roles = PageProfiles[page].roles;
      return roles !== undefined && roles.indexOf(role) !== -1;
    });
  });
}
function roundOverPages() {
  return pageSet("roundOver", function () {
    return pagesWithRole("tally").concat(pagesWithRole("preTally"));
  });
}
function inRoundPages() {
  return pageSet("inRound", function () {
    return pagesWithRole("board").concat(roundOverPages());
  });
}
function roundInProgress() {
  const page = gPages.detect();
  if (pagesWithRole("board").indexOf(page) === -1) {
    return false;
  }
  logInfo("task.stoodAside", { task: gTaskController.runningTask, page });
  return true;
}
function preTallyPages() {
  return pagesWithRole("preTally");
}
function heartSweepPages() {
  return pageSet("heartSweep", function () {
    return pagesWithRole("heartSweep").concat(pagesWithRole("interrupt"));
  });
}
function pagesWithDeclaredExit() {
  return pageSet("exit", function () {
    const out = [];
    for (const page in PageRoutes) {
      const rows = PageRoutes[page] || [];
      for (let i = 0; i < rows.length; i++) {
        if (rows[i].via === "back") {
          out.push(page);
          break;
        }
      }
    }
    return out;
  });
}
function pagesWithAnchor(anchor) {
  return pageSet("anchor:" + anchor, function () {
    const out = [];
    for (const key in Page) {
      const def = Page[key];
      if (
        forecastAnchorAt(def, anchor) !== undefined &&
        out.indexOf(def.name) === -1
      ) {
        out.push(def.name);
      }
    }
    return out;
  });
}
class PageRouter {
  historyDepth;
  keepShots;
  shotDepth;
  fps;
  page;
  key;
  def;
  since;
  seenAt;
  history;
  subscriptions;
  tsum;
  nextIndex;
  dispatching;
  shotSeq;
  shotDirReady;
  constructor() {
    this.historyDepth = 20;
    this.keepShots = true;
    this.shotDepth = Config.reportTrailFrames;
    this.fps = PageBaselineFps;
    this.page = "unknown";
    this.key = "";
    this.def = null;
    this.since = 0;
    this.seenAt = 0;
    this.history = [];
    this.subscriptions = [];
    this.tsum = undefined;
    this.nextIndex = 0;
    this.dispatching = false;
    this.shotSeq = 0;
    this.shotDirReady = false;
  }
  attach(tsum) {
    this.tsum = tsum;
    this.page = "unknown";
    this.key = "";
    this.def = null;
    this.since = 0;
    this.seenAt = 0;
    this.history = [];
    this.shotSeq = 0;
  }
  detach() {
    this.tsum = undefined;
  }
  owner() {
    if (this.tsum === undefined) {
      throw new Error(
        "PageRouter is not attached to a Tsum (call gPages.attach in start())",
      );
    }
    return this.tsum;
  }
  subscribe(sub) {
    const entry = {
      id: sub.id,
      category: sub.category,
      what: sub.what,
      steps: sub.steps,
      pages: sub.pages,
      goals: sub.goals,
      after: sub.after,
      acts: sub.acts,
      takes: subscriptionTakes(sub.steps),
      order: sub.order || 0,
      every: !!sub.every,
      once: !!sub.once,
      index: this.nextIndex++,
    };
    for (let i = 0; i < this.subscriptions.length; i++) {
      if (this.subscriptions[i].id === entry.id) {
        entry.index = this.subscriptions[i].index;
        this.subscriptions[i] = entry;
        return entry;
      }
    }
    this.subscriptions.push(entry);
    return entry;
  }
  unsubscribe(id) {
    for (let i = 0; i < this.subscriptions.length; i++) {
      if (this.subscriptions[i].id === id) {
        this.subscriptions.splice(i, 1);
        return true;
      }
    }
    return false;
  }
  wants(sub, page, goal) {
    if (sub.pages.indexOf(page) === -1) {
      return false;
    }
    if (sub.category === "navigate") {
      if (goal === "") {
        return false;
      }
      if (page === goal) {
        return false;
      }
    }
    if (sub.goals !== undefined && sub.goals.indexOf(goal) === -1) {
      return false;
    }
    return true;
  }
  plan(page, goal, changed) {
    const wanted = [];
    for (let i = 0; i < this.subscriptions.length; i++) {
      const sub = this.subscriptions[i];
      if (!changed && !sub.every) {
        continue;
      }
      if (this.wants(sub, page, goal)) {
        wanted.push(sub);
      }
    }
    wanted.sort(comparePageSubscriptions);
    return this.resolveDependencies(wanted);
  }
  resolveDependencies(sorted) {
    const present = {};
    for (let i = 0; i < sorted.length; i++) {
      present[sorted[i].id] = true;
    }
    const done = {};
    const remaining = sorted.slice();
    const out = [];
    while (remaining.length > 0) {
      let picked = -1;
      for (let i = 0; i < remaining.length && picked === -1; i++) {
        const after = remaining[i].after;
        let ready = true;
        for (let d = 0; after !== undefined && d < after.length; d++) {
          if (present[after[d]] === true && done[after[d]] !== true) {
            ready = false;
            break;
          }
        }
        if (ready) {
          picked = i;
        }
      }
      if (picked === -1) {
        const stuck = [];
        for (let i = 0; i < remaining.length; i++) {
          stuck.push(remaining[i].id);
        }
        logWarn(
          "page.subscriptionCycle",
          "Subscription dependency cycle; running the rest in priority order",
          { subscriptions: stuck },
        );
        return out.concat(remaining);
      }
      const sub = remaining.splice(picked, 1)[0];
      done[sub.id] = true;
      out.push(sub);
    }
    return out;
  }
  validate() {
    const byId = {};
    for (let i = 0; i < this.subscriptions.length; i++) {
      byId[this.subscriptions[i].id] = this.subscriptions[i];
    }
    for (let i = 0; i < this.subscriptions.length; i++) {
      const sub = this.subscriptions[i];
      const after = sub.after || [];
      for (let d = 0; d < after.length; d++) {
        const target = byId[after[d]];
        if (target === undefined) {
          throw new Error(
            "Page subscription " +
              sub.id +
              " runs after " +
              after[d] +
              ", which nothing registers",
          );
        }
        if (
          PageCategoryPriority[target.category] <
          PageCategoryPriority[sub.category]
        ) {
          throw new Error(
            "Page subscription " +
              sub.id +
              " runs after " +
              after[d] +
              ", which is in a lower band; `after` may only wait for the same or a higher band",
          );
        }
      }
    }
  }
  profile(page) {
    return PageProfiles[page];
  }
  durationOf(page) {
    const profile = PageProfiles[page];
    if (profile.kind !== "transient" || !profile.durationMs) {
      return 0;
    }
    const fps = this.fps > 0 ? this.fps : PageBaselineFps;
    return Math.round((profile.durationMs * PageBaselineFps) / fps);
  }
  remainingMs() {
    const total = this.durationOf(this.page);
    if (total === 0) {
      return 0;
    }
    const left = total - (Date.now() - this.since);
    return left > 0 ? left : 0;
  }
  score(tsum, img, key, page) {
    const colors = page.colors || [];
    const failed = [];
    let total = 0;
    const blocks =
      colors.length === 0
        ? []
        : Config.pageShiftTolerance
          ? tsum.getColorBlocks(img, colors)
          : tsum.getColors(img, colors).map(function (c) {
              return [c];
            });
    const shifts = blocks.length > 0 ? blocks[0].length : 0;
    let shift = 0;
    for (let k = 0; k < shifts; k++) {
      const kFailed = [];
      let kTotal = 0;
      for (let i = 0; i < colors.length; i++) {
        const c = colors[i];
        const diff = absColor(c, blocks[i][k]);
        if (diff < c.threshold === c.match) {
          const slack = c.match
            ? 1 - diff / c.threshold
            : (diff - c.threshold) / c.threshold;
          kTotal += slack < 0 ? 0 : slack > 1 ? 1 : slack;
        } else {
          kFailed.push(i);
        }
      }
      if (
        k === 0 ||
        kFailed.length < failed.length ||
        (kFailed.length === failed.length && kTotal > total)
      ) {
        failed.length = 0;
        for (let i = 0; i < kFailed.length; i++) {
          failed.push(kFailed[i]);
        }
        total = kTotal;
        shift = k;
      }
      if (failed.length === 0) {
        break;
      }
    }
    return {
      page,
      key,
      pass: colors.length > 0 && failed.length === 0,
      score: colors.length > 0 ? total / colors.length : 0,
      probes: colors.length,
      failed,
      shift,
    };
  }
  sweep(times, timeout, expect) {
    const tsum = this.owner();
    if (times === undefined) {
      times = 2;
    }
    if (timeout === undefined) {
      timeout = 700;
    }
    const start = Date.now();
    let captureMs = 0;
    let scoreMs = 0;
    let passes = 0;
    let scored = 0;
    while (tsum.isRunning) {
      let best = null;
      let rival = null;
      for (let t = 0; t < times; t++) {
        best = null;
        rival = null;
        const t0 = Date.now();
        const img = tsum.screenshot();
        const t1 = Date.now();
        captureMs += t1 - t0;
        passes++;
        scored = 0;
        try {
          for (const key in Page) {
            const def = Page[key];
            if (expect !== undefined && expect.indexOf(def.name) === -1) {
              continue;
            }
            if (def.targeted) {
              continue;
            }
            const match = this.score(tsum, img, key, def);
            scored++;
            if (!match.pass) {
              continue;
            }
            if (best === null || betterPageMatch(match, best)) {
              if (best !== null && best.page.name !== match.page.name) {
                rival = best;
              }
              best = match;
            } else if (
              match.page.name !== best.page.name &&
              (rival === null || betterPageMatch(match, rival))
            ) {
              rival = match;
            }
          }
        } finally {
          scoreMs += Date.now() - t1;
          releaseImage(img);
        }
        if (t < times - 1) {
          tsum.sleep(PageSweepSpacingMs);
        }
      }
      if (best !== null) {
        const margin =
          rival === null
            ? 1
            : best.probes > rival.probes
              ? 1
              : best.score - rival.score;
        if (margin < Config.pageMinMargin) {
          logDebug("page.rejected", {
            phase: "sweep",
            page: best.page.name,
            key: best.key,
            margin: +margin.toFixed(2),
            minMargin: Config.pageMinMargin,
            rivalPage: rival.page.name,
            rivalKey: rival.key,
            durationMs: Date.now() - start,
          });
        } else {
          logDebug("page.matched", {
            phase: "sweep",
            page: best.page.name,
            key: best.key,
            score: +best.score.toFixed(2),
            margin: rival === null ? undefined : +margin.toFixed(2),
            shift: best.shift,
            durationMs: Date.now() - start,
            captureMs,
            scoreMs,
            passes,
            scored,
            narrowed: expect !== undefined,
          });
          return best;
        }
      }
      if (Date.now() - start >= timeout) {
        logDebug("page.unmatched", {
          durationMs: Date.now() - start,
          captureMs,
          scoreMs,
          passes,
          scored,
          narrowed: expect !== undefined,
        });
        return null;
      }
      tsum.sleep(PageSweepSpacingMs);
    }
    return null;
  }
  detectObject(times, timeout, expect, goal) {
    this.react(this.observe(times, timeout, expect, goal));
    return this.def;
  }
  detect(times, timeout, expect, goal) {
    this.detectObject(times, timeout, expect, goal);
    return this.page;
  }
  observe(times, timeout, expect, goal) {
    const match = this.sweep(times, timeout, expect);
    const changed = this.file(match);
    return this.buildEvent(changed, goal === undefined ? "" : goal);
  }
  peek(times, timeout) {
    const match = this.sweep(times, timeout);
    return match === null ? null : match.page;
  }
  file(match) {
    const now = Date.now();
    const page = match === null ? "unknown" : match.page.name;
    const key = match === null ? "" : match.key;
    this.seenAt = now;
    this.def = match === null ? null : match.page;
    this.key = key;
    if (page === this.page && this.since !== 0) {
      return false;
    }
    if (this.history.length > 0) {
      this.history[0].leftAt = now;
    }
    this.page = page;
    this.since = now;
    this.pushHistory(page, key, now);
    return true;
  }
  pushHistory(page, key, at) {
    if (this.historyDepth <= 0) {
      return;
    }
    const visit = {
      page,
      key,
      at,
      leftAt: 0,
      kind: PageProfiles[page].kind,
      shot:
        this.keepShots && this.shotDepth > 0 ? this.saveHistoryShot(page) : "",
    };
    this.history.unshift(visit);
    for (let i = this.shotDepth; i < this.history.length; i++) {
      const old = this.history[i];
      if (old.shot !== "") {
        execute('rm -f "' + old.shot + '"');
        old.shot = "";
      }
    }
    while (this.history.length > this.historyDepth) {
      const dropped = this.history.pop();
      if (dropped !== undefined && dropped.shot !== "") {
        execute('rm -f "' + dropped.shot + '"');
      }
    }
  }
  historyDir() {
    return this.owner().storagePath + "/" + Config.recordDir + "/pageHistory";
  }
  saveHistoryShot(page) {
    const tsum = this.owner();
    const dir = this.historyDir();
    if (!this.shotDirReady) {
      execute("mkdir -p " + dir);
      execute("rm -f " + dir + "/*.png");
      this.shotDirReady = true;
    }
    const seq = this.shotSeq++;
    let stamp = "" + seq;
    while (stamp.length < 5) {
      stamp = "0" + stamp;
    }
    const path = dir + "/" + stamp + "_" + page + ".png";
    const img = tsum.screenshot();
    try {
      saveImage(img, path);
      return path;
    } catch (e) {
      logWarn(
        "page.historyFrameFailed",
        "Could not save the page history frame",
        { path, errorText: "" + e },
      );
      return "";
    } finally {
      releaseImage(img);
    }
  }
  buildEvent(changed, goal) {
    return {
      page: this.page,
      def: this.def,
      key: this.key,
      previous: this.history.length > 1 ? this.history[1].page : "unknown",
      changed,
      at: this.seenAt,
      age: this.seenAt - this.since,
      kind: PageProfiles[this.page].kind,
      remainingMs: this.remainingMs(),
      goal,
      stoppedBy: "",
      ts: this.owner(),
    };
  }
  perform(sub, event) {
    const tsum = event.ts;
    for (let i = 0; i < sub.steps.length; i++) {
      const step = sub.steps[i];
      switch (step.do) {
        case "tap": {
          const at =
            event.def === null
              ? undefined
              : forecastAnchorAt(event.def, step.anchor);
          if (at === undefined) {
            throw new Error(
              sub.id +
                " presses `" +
                step.anchor +
                "`, which entry " +
                (event.key === "" ? "(none)" : event.key) +
                " does not carry",
            );
          }
          tsum.tap(at);
          break;
        }
        case "tapAt":
          tsum.tap(step.at);
          break;
        case "settle":
          tsum.settleScreen(step.ms);
          break;
        case "sleep":
          tsum.sleep(step.ms);
          break;
        case "waitOut":
          this.waitOut();
          break;
        case "log":
          logInfo(step.event, step.message);
          break;
        case "call":
          step.run.call(tsum, event);
          break;
      }
    }
  }
  react(event) {
    if (this.dispatching) {
      logWarn(
        "page.dispatchReentered",
        "A handler looked at the screen mid-dispatch; that look was not broadcast",
        { page: event.page },
      );
      return;
    }
    const tsum = event.ts;
    const queue = this.plan(event.page, event.goal, event.changed);
    if (queue.length === 0) {
      return;
    }
    this.dispatching = true;
    let stopped = false;
    try {
      for (let i = 0; i < queue.length; i++) {
        const sub = queue[i];
        if (!tsum.isRunning) {
          break;
        }
        if (stopped && sub.category !== "notify") {
          continue;
        }
        if (sub.acts !== undefined && !sub.acts(event)) {
          continue;
        }
        let acted = ForecastActingBands.indexOf(sub.category) !== -1;
        try {
          this.perform(sub, event);
        } catch (e) {
          logError("page.subscriptionThrew", "Page subscription threw", {
            subscription: sub.id,
            page: event.page,
            errorText: "" + e,
          });
          acted = false;
        }
        if (sub.once) {
          this.unsubscribe(sub.id);
        }
        if (acted) {
          stopped = true;
          event.stoppedBy = sub.id;
          logDebug("page.dispatchStopped", {
            page: event.page,
            stoppedBy: sub.id,
          });
        }
      }
    } finally {
      this.dispatching = false;
    }
  }
  matches(pageName) {
    const tsum = this.owner();
    let found = false;
    let img = null;
    try {
      for (const pageId in Page) {
        const page = Page[pageId];
        if (pageName !== page.name) {
          continue;
        }
        if (img == null) {
          img = tsum.screenshot();
        }
        const colors = page.colors || [];
        found = false;
        for (let i = 0; i < colors.length; i++) {
          found = isSameColor(tsum.getColor(img, colors[i]), colors[i], 20);
          if (!found) {
            break;
          }
        }
        if (found) {
          break;
        }
      }
    } finally {
      if (img != null) {
        releaseImage(img);
      }
    }
    logDebug("page.probed", { page: pageName, found });
    return found;
  }
  waitOut() {
    const left = this.remainingMs();
    if (left <= 0) {
      return;
    }
    logDebug("page.waitOut", { page: this.page, remainingMs: left });
    this.owner().sleep(left);
  }
  navigate(goal, abort) {
    return this.drive(goal, false, abort);
  }
  drive(goal, waypoint, abort) {
    const tsum = this.owner();
    const plan = NavPlans[goal];
    if (plan === undefined) {
      logError("nav.noPlan", "No navigation plan for this page", { goal });
      return false;
    }
    if (plan.via !== undefined && !this.oneTapFrom(goal)) {
      this.drive(plan.via, true, abort);
    }
    const guard = tsum.newStallGuard("navigate:" + goal);
    while (tsum.isRunning) {
      if (!tsum.isAppOn()) {
        tsum.startApp();
      }
      if (tsum.isStartupPhase && plan.startupWaitMs > 0) {
        tsum.settleScreen(plan.startupWaitMs);
      }
      const page = this.detect(plan.times, plan.timeout, undefined, goal);
      logInfo("page.current", { page, goal });
      if (page === goal) {
        if (waypoint) {
          if (plan.arrive !== undefined) {
            plan.arrive.call(tsum);
          }
          return true;
        }
        if (this.holdGoal(goal, plan.holdMs)) {
          if (plan.settleMaxMs !== undefined) {
            tsum.settleScreen(plan.settleMaxMs);
          }
          if (this.detect(1, 500, undefined, goal) === goal) {
            if (plan.arrive !== undefined) {
              plan.arrive.call(tsum);
            }
            return true;
          }
        }
      }
      if (abort !== undefined && abort()) {
        return false;
      }
      if (
        page !== goal &&
        !this.hasMover(page, goal) &&
        guard.noRoute !== page
      ) {
        guard.noRoute = page;
        logWarn(
          "nav.noRoute",
          "No handler moves off this page toward the goal",
          { page, goal },
        );
      }
      tsum.checkStall(guard, this.page);
      if (!waypoint && plan.restMs > 0) {
        tsum.sleep(plan.restMs);
      }
    }
    return false;
  }
  holdGoal(goal, budgetMs) {
    if (budgetMs <= 0) {
      return true;
    }
    const tsum = this.owner();
    const until = Date.now() + budgetMs;
    let agreed = 1;
    while (tsum.isRunning && agreed < NavHoldLooks) {
      tsum.sleep(PageSweepSpacingMs);
      if (this.detect(1, 0, undefined, goal) === goal) {
        agreed++;
        continue;
      }
      agreed = 0;
      if (Date.now() >= until) {
        logDebug("page.heldOff", { goal, page: this.page, budgetMs });
        return false;
      }
    }
    return tsum.isRunning;
  }
  hasMover(page, goal) {
    const queue = this.plan(page, goal, true);
    for (let i = 0; i < queue.length; i++) {
      if (queue[i].category === "navigate") {
        return true;
      }
    }
    return false;
  }
  oneTapFrom(goal) {
    const def = this.peek(1, 500);
    if (def === null) {
      return false;
    }
    if (def.name === goal) {
      return true;
    }
    for (const anchor in AnchorRoutes) {
      if (AnchorRoutes[anchor].to === goal && def[anchor] !== undefined) {
        return true;
      }
    }
    return false;
  }
  trail(count) {
    const max = count === undefined ? 5 : count;
    const parts = [];
    for (let i = 0; i < this.history.length && i < max; i++) {
      const visit = this.history[i];
      const until = visit.leftAt === 0 ? Date.now() : visit.leftAt;
      parts.push(
        visit.page + "(" + ((until - visit.at) / 1e3).toFixed(1) + "s)",
      );
    }
    return parts.join(" < ");
  }
}
var gPages = new PageRouter();
class Tsum {
  debug;
  autoLaunch;
  isRunning;
  gestureOpen;
  yieldAsked;
  isStartupPhase;
  runTimes;
  myTsum;
  myTsumColor;
  myTsumIdx;
  boardClusters;
  boardClusterSizes;
  boardScaleReads;
  boardScaleTrend;
  edgeWashBackoffUntil;
  storagePath;
  originScreenWidth;
  originScreenHeight;
  screenHeight;
  screenWidth;
  gameOffsetX;
  gameOffsetY;
  gameHeight;
  gameWidth;
  resizeRatio;
  captureGameRatio;
  playOffsetX;
  playOffsetY;
  playHeight;
  playWidth;
  playResizeWidth;
  playResizeHeight;
  uniqueTsumCount;
  maxChainsPerScan;
  prioritizeMyTsum;
  myTsumPriorityHeld;
  logs;
  scoreItem;
  coinItem;
  expItem;
  timeItem;
  bubbleItem;
  comboItem;
  sentToZero;
  skillInterval;
  skillSettleMs;
  skillReactivationMs;
  skillActivatedAt;
  skillLevel;
  skillType;
  gameBubbles;
  skillAutoTap;
  skillAutoTapInterval;
  _lastSkillAutoTap;
  _skillCooldownUntil;
  _appOnCheckedAt;
  _gameBuild;
  overloadPending;
  unlockLevelHoursWait;
  autoUnlockMyTsumLevel;
  myTsumCapSeen;
  myTsumCapRetryAt;
  buyBoxType;
  buyBoxSize;
  buyBoxMaxPurchases;
  roundDelayMs;
  maxRoundMs;
  maxRoundAction;
  stopAfterGames;
  stopAfterAction;
  gamesTowardStop;
  nextRoundAt;
  sendHearts;
  receiveOneByOne;
  keepRuby;
  skipMedals;
  sendHeartMaxDuring;
  useFan;
  record;
  receiveCheckLimit;
  bubbleStrategy;
  bubbleHoldUntil;
  bubbleSightings;
  holdBubblesLastFeverSec;
  noSkillLastFeverSec;
  lorcanaCard;
  claimAllWithoutCoins;
  gameOverGraceMs;
  sendHeartsDownwards;
  _walkVisits;
  _walkFrames;
  _walkFrameCount;
  _walkSession;
  _walkStartedAt;
  settings;
  pendingSettings;
  bonus5to4;
  receiveSecondItem;
  tsumAppRestartFrequency;
  _uiDumpFailures;
  _lastDebugShot;
  _touchDevice;
  collectUnknownScreens;
  _lastCorpusShot;
  _corpusShots;
  _lastReportAt;
  _reportCount;
  trackRoundStats;
  roundNumber;
  openingRound;
  roundUid;
  lastRound;
  roundStartedAt;
  roundEndedAt;
  roundBaseCoins;
  tallyRow;
  tallySkipTapAt;
  tallySkipTaps;
  roundSettings;
  baseCoinReads;
  baseCoinHits;
  _statsDebugShots;
  runCoins;
  runClock;
  constructor(detect, logs) {
    this.debug = false;
    this.autoLaunch = false;
    this.isRunning = true;
    this.gestureOpen = false;
    this.yieldAsked = false;
    this.isStartupPhase = true;
    this.runTimes = 0;
    this.myTsum = "";
    this.myTsumColor = null;
    this.myTsumIdx = -1;
    this.boardClusters = [];
    this.boardClusterSizes = [];
    this.storagePath = getStoragePath();
    const size = getScreenSize();
    this.originScreenWidth = size.width;
    this.originScreenHeight = size.height;
    this.screenHeight = size.height;
    this.screenWidth = size.width;
    this.gameOffsetX = 0;
    this.gameOffsetY = 0;
    this.gameHeight = 0;
    this.gameWidth = 0;
    this.resizeRatio = Math.max(1, this.screenWidth / 360);
    this.captureGameRatio = 0;
    this.playOffsetX = 0;
    this.playOffsetY = 0;
    this.playHeight = 0;
    this.playWidth = 0;
    this.playResizeWidth = Config.screenResize;
    this.playResizeHeight = Config.screenResize;
    this.uniqueTsumCount = 5;
    this.maxChainsPerScan = 6;
    this.prioritizeMyTsum = false;
    this.myTsumPriorityHeld = false;
    this.logs = logs;
    this.scoreItem = false;
    this.coinItem = false;
    this.expItem = false;
    this.timeItem = false;
    this.bubbleItem = false;
    this.comboItem = false;
    this.sentToZero = false;
    this.skillInterval = 3e3;
    this.skillSettleMs = 0;
    this.skillReactivationMs = 0;
    this.skillActivatedAt = 0;
    this.skillLevel = 3;
    this.skillType = "";
    this.gameBubbles = [];
    this.boardScaleReads = [];
    this.boardScaleTrend = 0;
    this.edgeWashBackoffUntil = 0;
    this.skillAutoTap = false;
    this.skillAutoTapInterval = 400;
    this._lastSkillAutoTap = 0;
    this._skillCooldownUntil = 0;
    this._appOnCheckedAt = 0;
    this._gameBuild = null;
    this.overloadPending = false;
    this.unlockLevelHoursWait = 0;
    this.autoUnlockMyTsumLevel = false;
    this.myTsumCapSeen = false;
    this.myTsumCapRetryAt = 0;
    this.buyBoxType = "premium";
    this.buyBoxSize = "one";
    this.buyBoxMaxPurchases = 0;
    this.roundDelayMs = 0;
    this.maxRoundMs = 0;
    this.maxRoundAction = "coast";
    this.stopAfterGames = 0;
    this.stopAfterAction = "autoPlayOff";
    this.gamesTowardStop = 0;
    this.nextRoundAt = 0;
    this.sendHearts = false;
    this.receiveOneByOne = false;
    this.keepRuby = false;
    this.skipMedals = false;
    this.sendHeartMaxDuring = 0;
    this.useFan = true;
    this.record = { hearts_count: { receivedCount: 0, sentCount: 0 } };
    this.receiveCheckLimit = 5;
    this.bubbleStrategy = "one_mid_chain";
    this.bubbleHoldUntil = 0;
    this.bubbleSightings = [];
    this.holdBubblesLastFeverSec = 0;
    this.noSkillLastFeverSec = 0;
    this.lorcanaCard = false;
    this.pendingSettings = {};
    this.claimAllWithoutCoins = false;
    this.gameOverGraceMs = 20 * 1e3;
    this.sendHeartsDownwards = true;
    this._walkVisits = [];
    this._walkFrames = {};
    this._walkFrameCount = 0;
    this._walkSession = "";
    this._walkStartedAt = 0;
    this._uiDumpFailures = 0;
    this._lastDebugShot = 0;
    this.collectUnknownScreens = false;
    this._lastCorpusShot = 0;
    this._corpusShots = 0;
    this._lastReportAt = 0;
    this._reportCount = 0;
    this.trackRoundStats = true;
    this.roundNumber = 0;
    this.openingRound = false;
    this.roundUid = "";
    this.lastRound = null;
    this.roundStartedAt = 0;
    this.roundEndedAt = 0;
    this.roundBaseCoins = -1;
    this.tallyRow = { buttons: false, medals: false, play: false };
    this.tallySkipTapAt = 0;
    this.tallySkipTaps = 0;
    this.roundSettings = undefined;
    this.baseCoinReads = 0;
    this.baseCoinHits = 0;
    this._statsDebugShots = 0;
    this.runCoins = {
      rounds: 0,
      baseRounds: 0,
      baseTotal: 0,
      finalRounds: 0,
      finalTotal: 0,
    };
    this.runClock = { startedAt: Date.now(), rounds: 0, roundSec: 0 };
    this.init(detect);
  }
}
Tsum.prototype.init = function (detect) {
  logInfo("screen.calculateSize");
  let isFat = false;
  if (this.screenHeight / this.screenWidth < 1.5) {
    isFat = true;
    this.gameHeight = this.screenHeight;
    this.gameWidth = this.screenHeight / 1.5;
    this.gameOffsetY = Math.floor(
      ((this.gameWidth * 16) / 9 - this.gameHeight) / 2,
    );
    this.gameOffsetX = Math.floor((this.gameWidth - this.screenWidth) / 2);
  } else {
    this.gameWidth = this.screenWidth;
    this.gameHeight = (this.screenWidth / 9) * 16;
    this.gameOffsetX = 0;
    this.gameOffsetY = Math.floor((this.gameHeight - this.screenHeight) / 2);
    logDebug("screen.tallGeometry", {
      gameHeight: this.gameHeight,
      screenHeight: this.screenHeight,
      gameWidth: this.gameWidth,
    });
  }
  if (detect && this.screenHeight / this.screenWidth > 16 / 9) {
    logInfo("screen.detect", { reason: "specialScreenRatio" });
    this.gameWidth = this.screenWidth;
    this.gameHeight = this.gameWidth * 1.5;
    this.gameOffsetX = 0;
    this.gameOffsetY = detectOffsetYInGame();
  }
  this.captureGameRatio = this.gameWidth / 1080;
  if (isFat) {
    this.playWidth = this.gameWidth;
    this.playOffsetX = Math.max(-this.gameOffsetX, 0);
  } else {
    this.playWidth = this.screenWidth;
    this.playOffsetX = 0;
  }
  this.playHeight = this.playWidth;
  this.playOffsetY = PlayAreaTopY * this.captureGameRatio - this.gameOffsetY;
  logInfo("screen.offset", {
    gameOffsetX: this.gameOffsetX,
    gameOffsetY: this.gameOffsetY,
    screenHeight: this.screenHeight,
    screenWidth: this.screenWidth,
  });
  this.declareReadTop();
  execute("mkdir -p " + this.storagePath + "/tmp");
  execute("mkdir -p " + this.storagePath + "/" + Config.recordDir);
};
Tsum.prototype.screenshot = function () {
  return getScreenshotModify(
    0,
    0,
    this.originScreenWidth,
    this.originScreenHeight,
    this.originScreenWidth / this.resizeRatio,
    this.originScreenHeight / this.resizeRatio,
    100,
  );
};
Tsum.prototype.playScreenshotSquare = function () {
  return getScreenshotModify(
    this.playOffsetX,
    this.playOffsetY,
    this.playWidth,
    this.playHeight,
    this.playResizeWidth,
    this.playResizeHeight,
    100,
  );
};
Tsum.prototype.banner = function (message, durationMs, plays) {
  if (typeof showBanner !== "function") {
    return;
  }
  showBanner(message, durationMs, plays);
};
function emitScriptEvent(name, data) {
  if (typeof emitEvent !== "function") {
    return;
  }
  emitEvent(name, data);
}
Tsum.prototype.emit = function (name, data) {
  emitScriptEvent(name, data);
};
Tsum.prototype.declareReadTop = function () {
  if (typeof setReadTop !== "function") {
    return;
  }
  let top = Infinity;
  const pages = Page;
  for (const key in pages) {
    const colors = pages[key].colors;
    for (let i = 0; i < colors.length; i++) {
      top = Math.min(top, colors[i].y);
    }
  }
  const regions = StatsRegions;
  for (const key in regions) {
    top = Math.min(top, regions[key].y);
  }
  setReadTop(Math.max(0, this.toRealXY(0, top).y));
};
Tsum.prototype.toResizeXY = function (x, y) {
  const rx = Math.floor(
    (x * this.captureGameRatio - this.gameOffsetX) / this.resizeRatio,
  );
  const ry = Math.floor(
    (y * this.captureGameRatio - this.gameOffsetY) / this.resizeRatio,
  );
  return { x: rx, y: ry };
};
Tsum.prototype.toResizeXYs = function (xy) {
  return this.toResizeXY(xy.x, xy.y);
};
Tsum.prototype.getColor = function (img, xy) {
  const rxy = this.toResizeXYs(xy);
  return getImageColor(img, Math.max(rxy.x, 0), Math.max(rxy.y, 0));
};
Tsum.prototype.getColors = function (img, xys) {
  const pts = [];
  for (let i = 0; i < xys.length; i++) {
    const rxy = this.toResizeXYs(xys[i]);
    pts.push({ x: Math.max(rxy.x, 0), y: Math.max(rxy.y, 0) });
  }
  return getImageColors(img, pts);
};
Tsum.prototype.getColorBlocks = function (img, xys) {
  const maxX = Math.trunc(this.originScreenWidth / this.resizeRatio) - 1;
  const maxY = Math.trunc(this.originScreenHeight / this.resizeRatio) - 1;
  const pts = [];
  for (let i = 0; i < xys.length; i++) {
    const rxy = this.toResizeXYs(xys[i]);
    const cx = Math.max(rxy.x, 0);
    const cy = Math.max(rxy.y, 0);
    pts.push({ x: cx, y: cy });
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) {
          continue;
        }
        pts.push({
          x: Math.min(Math.max(cx + dx, 0), maxX),
          y: Math.min(Math.max(cy + dy, 0), maxY),
        });
      }
    }
  }
  const flat = getImageColors(img, pts);
  const blocks = [];
  for (let i = 0; i < xys.length; i++) {
    blocks.push(flat.slice(i * 9, i * 9 + 9));
  }
  return blocks;
};
Tsum.prototype.toRealXY = function (x, y) {
  const rx = Math.floor(x * this.captureGameRatio - this.gameOffsetX);
  const ry = Math.floor(y * this.captureGameRatio - this.gameOffsetY);
  return { x: rx, y: ry };
};
Tsum.prototype.toRealXYs = function (xy) {
  return this.toRealXY(xy.x, xy.y);
};
Tsum.prototype.isOnScreenshot = function (img, pageObject, colorDiff) {
  return !!(
    pageObject &&
    pageObject.color &&
    isSameColor(pageObject.color, this.getColor(img, pageObject), colorDiff)
  );
};
Tsum.prototype.tap = function (xy, during) {
  if (!this.isRunning) {
    return;
  }
  if (during === undefined) {
    during = 50;
  }
  const rxy = this.toRealXYs(xy);
  tap(rxy.x, rxy.y, during);
  this.gestureOpen = false;
};
Tsum.prototype.tapDown = function (xy, during) {
  if (!this.isRunning) {
    return;
  }
  if (during === undefined) {
    during = 50;
  }
  const rxy = this.toRealXYs(xy);
  this.gestureOpen = true;
  tapDown(rxy.x, rxy.y, during);
};
Tsum.prototype.moveTo = function (xy, during, wait) {
  if (!this.gestureOpen) {
    return;
  }
  if (during === undefined) {
    during = 50;
  }
  const rxy = this.toRealXYs(xy);
  moveTo(rxy.x, rxy.y, during, !!wait);
};
Tsum.prototype.tapUp = function (xy, during) {
  if (!this.gestureOpen) {
    return;
  }
  this.gestureOpen = false;
  if (during === undefined) {
    during = 50;
  }
  const rxy = this.toRealXYs(xy);
  tapUp(rxy.x, rxy.y, during);
};
Tsum.prototype.dragList = function (x, path, settleMs, sample) {
  const points = [];
  for (let y = sample.fromY; y <= sample.toY; y += sample.step) {
    for (let i = 0; i < sample.xs.length; i++) {
      points.push({ x: sample.xs[i], y });
    }
  }
  let before;
  const first = this.screenshot();
  try {
    before = this.getColors(first, points);
  } finally {
    releaseImage(first);
  }
  const last = path.length - 1;
  this.tapDown({ x, y: path[0] }, 50);
  for (let i = 0; i <= last; i++) {
    this.moveTo({ x, y: path[i] }, i === last ? 500 : 50);
  }
  this.tapUp({ x, y: path[last] }, 100);
  this.settleScreen(settleMs - ScreenSettle.leadMs);
  let moved = 0;
  const second = this.screenshot();
  try {
    const after = this.getColors(second, points);
    for (let i = 0; i < after.length; i++) {
      if (absColor(before[i], after[i]) > sample.threshold) {
        moved++;
      }
    }
  } finally {
    releaseImage(second);
  }
  return moved;
};
Tsum.prototype.exitUnknownPage = function () {
  this.saveCorpusFrame("unknown");
  if (this.dismissSystemDialog()) {
    return;
  }
  keycode("KEYCODE_DPAD_DOWN", 50);
  this.sleep(500);
  keycode("KEYCODE_ENTER", 50);
  this.tap(Button.gameQuestionCancel);
  this.tap(Button.gameQuestionCancel2);
  this.tap(Button.outClose);
  this.tap(Button.gameStop);
  this.sleep(500);
};
Tsum.prototype.sleepUntil = function (deadline) {
  const remaining = deadline - Date.now();
  if (remaining > 0) {
    this.sleep(remaining);
  }
};
function screenSettleSample(ts, points) {
  const img = ts.screenshot();
  try {
    return ts.getColors(img, points);
  } finally {
    releaseImage(img);
  }
}
Tsum.prototype.settleScreen = function (maxMs) {
  if (!this.isRunning) {
    return false;
  }
  const budget = maxMs === undefined ? ScreenSettle.maxMs : maxMs;
  const points = [];
  for (let i = 0; i < ScreenSettle.ys.length; i++) {
    for (let j = 0; j < ScreenSettle.xs.length; j++) {
      points.push({ x: ScreenSettle.xs[j], y: ScreenSettle.ys[i] });
    }
  }
  this.sleep(ScreenSettle.leadMs);
  const startedAt = Date.now();
  let before = screenSettleSample(this, points);
  let moved = points.length;
  let polls = 0;
  while (this.isRunning && Date.now() - startedAt < budget) {
    this.sleep(ScreenSettle.spacingMs);
    const after = screenSettleSample(this, points);
    polls++;
    moved = 0;
    for (let i = 0; i < after.length; i++) {
      if (absColor(before[i], after[i]) > ScreenSettle.threshold) {
        moved++;
      }
    }
    if (moved <= ScreenSettle.maxMoved) {
      logDebug("screen.settled", {
        still: true,
        ms: Date.now() - startedAt,
        moved,
        polls,
      });
      return true;
    }
    before = after;
  }
  logDebug("screen.settled", {
    still: false,
    ms: Date.now() - startedAt,
    moved,
    polls,
    budgetMs: budget,
    stopped: !this.isRunning,
  });
  return false;
};
let BoardSettlePoints = null;
function boardSettleSample(ts) {
  if (BoardSettlePoints === null) {
    const step = BoardSettle.capture / BoardSettle.grid;
    BoardSettlePoints = [];
    for (let gy = 0; gy < BoardSettle.grid; gy++) {
      for (let gx = 0; gx < BoardSettle.grid; gx++) {
        BoardSettlePoints.push({
          x: Math.floor((gx + 0.5) * step),
          y: Math.floor((gy + 0.5) * step),
        });
      }
    }
  }
  const img = getScreenshotModify(
    ts.playOffsetX,
    ts.playOffsetY,
    ts.playWidth,
    ts.playHeight,
    BoardSettle.capture,
    BoardSettle.capture,
    100,
  );
  const out = [];
  try {
    const cols = getImageColors(img, BoardSettlePoints);
    for (let i = 0; i < cols.length; i++) {
      out.push((cols[i].r + cols[i].g + cols[i].b) / 3);
    }
  } finally {
    releaseImage(img);
  }
  return out;
}
function boardSettleDiff(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    d += Math.abs(a[i] - b[i]);
  }
  return d / a.length / 255;
}
Tsum.prototype.settleBoard = function (maxMs, minMs, onMoving) {
  if (!this.isRunning) {
    return false;
  }
  const budget = maxMs === undefined ? BoardSettle.maxMs : maxMs;
  const floor = minMs === undefined ? BoardSettle.minMs : minMs;
  const startedAt = Date.now();
  let before = boardSettleSample(this);
  let diff = 1;
  let quiet = 0;
  let reads = 1;
  let movingSeen = false;
  while (this.isRunning && Date.now() - startedAt < budget) {
    this.sleep(BoardSettle.spacingMs);
    const after = boardSettleSample(this);
    reads++;
    diff = boardSettleDiff(before, after);
    before = after;
    quiet = diff <= BoardSettle.maxDiff ? quiet + 1 : 0;
    if (quiet === 0 && !movingSeen && onMoving !== undefined) {
      movingSeen = true;
      onMoving();
    }
    if (quiet >= BoardSettle.quietReads && Date.now() - startedAt >= floor) {
      logDebug("screen.boardSettled", {
        still: true,
        ms: Date.now() - startedAt,
        diff: +diff.toFixed(3),
        reads,
      });
      return true;
    }
  }
  logDebug("screen.boardSettled", {
    still: false,
    ms: Date.now() - startedAt,
    diff: +diff.toFixed(3),
    reads,
    budgetMs: budget,
    stopped: !this.isRunning,
  });
  return false;
};
Tsum.prototype.mayContinue = function () {
  return this.isRunning && !this.yieldAsked;
};
Tsum.prototype.sleep = function (t) {
  if (typeof t !== "number") {
    t = 1e3;
  }
  let waitTime = t;
  while (this.isRunning && waitTime > 0) {
    if (waitTime <= 500) {
      sleep(waitTime);
      break;
    } else {
      sleep(500);
      waitTime -= 500;
    }
  }
};
const AppOnCacheMs = 3e3;
Tsum.prototype.isAppOn = function () {
  if (!this.autoLaunch) {
    return true;
  }
  if (
    this._appOnCheckedAt !== 0 &&
    Date.now() - this._appOnCheckedAt < AppOnCacheMs
  ) {
    return true;
  }
  const packageName = focusedPackage();
  if (packageName === null) {
    return false;
  }
  const build = buildOfPackage(packageName);
  if (build !== null) {
    this._gameBuild = build;
  }
  const isOn = packageName.indexOf("LGTMTM") !== -1;
  this._appOnCheckedAt = isOn ? Date.now() : 0;
  return isOn;
};
function focusedPackage() {
  let result = execute("dumpsys window").split("mCurrentFocus");
  if (result.length < 2) {
    return null;
  }
  result = result[1].split(" ");
  if (result.length < 3) {
    return null;
  }
  result = result[2].split("/");
  if (result.length < 2) {
    return null;
  }
  return result[0];
}
function focusedGameBuild() {
  const packageName = focusedPackage();
  return packageName === null ? null : buildOfPackage(packageName);
}
Tsum.prototype.invalidateAppOn = function () {
  this._appOnCheckedAt = 0;
};
const GamePackages = {
  ["global"]: "com.linecorp.LGTMTMG",
  ["jp"]: "com.linecorp.LGTMTM",
};
function buildOfPackage(packageName) {
  if (packageName === GamePackages["jp"]) {
    return "jp";
  }
  if (packageName === GamePackages["global"]) {
    return "global";
  }
  return null;
}
function installedGameBuilds() {
  const builds = ["global", "jp"];
  const installed = [];
  for (let i = 0; i < builds.length; i++) {
    if (
      execute("pm path " + GamePackages[builds[i]]).indexOf("package:") !== -1
    ) {
      installed.push(builds[i]);
    }
  }
  return installed;
}
Tsum.prototype.gameBuild = function () {
  const focused = focusedGameBuild();
  if (focused !== null) {
    this._gameBuild = focused;
    return focused;
  }
  if (this._gameBuild !== null) {
    return this._gameBuild;
  }
  const installed = installedGameBuilds();
  const build = installed.length === 1 ? installed[0] : "global";
  logInfo("app.build", "Game build read off the installed packages", {
    build,
    installed,
  });
  this._gameBuild = build;
  return build;
};
function startTsumTsumApp(build) {
  execute(
    "am start --activity-single-top -n " +
      GamePackages[build] +
      "/com.linecorp.LGTMTM.TsumTsum",
  );
}
const AppUpWaitMs = 3e4;
const AppUpPollMs = 500;
const AppOffWaitMs = 3e3;
const AppOffPollMs = 250;
Tsum.prototype.startApp = function () {
  if (!this.autoLaunch) {
    return;
  }
  logInfo("app.start");
  this.invalidateAppOn();
  startTsumTsumApp(this.gameBuild());
  this.awaitAppUp();
  logInfo("app.started", "TsumTsum app starting");
};
Tsum.prototype.awaitAppUp = function () {
  const startedAt = Date.now();
  const deadline = startedAt + AppUpWaitMs;
  let looks = 0;
  while (this.isRunning && Date.now() < deadline) {
    if (this.isAppOn()) {
      const page = gPages.peek(1, 0);
      looks++;
      if (page !== null) {
        logDebug("app.up", {
          ms: Date.now() - startedAt,
          looks,
          page: page.name,
        });
        return true;
      }
    }
    this.sleep(AppUpPollMs);
  }
  logWarn(
    "app.upTimeout",
    "The game did not reach a known screen after launch",
    { waitedMs: Date.now() - startedAt, looks, stopped: !this.isRunning },
  );
  return false;
};
Tsum.prototype.awaitAppOff = function () {
  if (!this.autoLaunch) {
    this.sleep(AppOffWaitMs);
    return false;
  }
  const startedAt = Date.now();
  const deadline = startedAt + AppOffWaitMs;
  while (this.isRunning) {
    this.invalidateAppOn();
    if (!this.isAppOn()) {
      logDebug("app.off", { ms: Date.now() - startedAt });
      return true;
    }
    if (Date.now() >= deadline) {
      break;
    }
    this.sleep(AppOffPollMs);
  }
  logWarn("app.offTimeout", "The game was still in front after force-stop", {
    waitedMs: Date.now() - startedAt,
    stopped: !this.isRunning,
  });
  return false;
};
Tsum.prototype.forceRestartApp = function () {
  if (!this.autoLaunch) {
    logWarn(
      "app.restartSkipped",
      "Not restarting the game app: 'Auto launch app' is off",
    );
    return false;
  }
  this.invalidateAppOn();
  execute("am force-stop " + GamePackages[this.gameBuild()]);
  this.awaitAppOff();
  this.isStartupPhase = true;
  this.startApp();
  return true;
};
Tsum.prototype.taskTsumAppRestart = function () {
  logInfo("app.restartPreparing", "Preparing to restart the Tsum app");
  if (!this.isAppOn()) {
    this.startApp();
  }
  gPages.navigate("FriendPage");
  logInfo("app.restarting", "Restarting the Tsum app");
  this.invalidateAppOn();
  execute("am force-stop " + GamePackages[this.gameBuild()]);
  this.awaitAppOff();
  if (!this.isAppOn()) {
    this.startApp();
  }
  gPages.navigate("FriendPage");
  logInfo("app.restarted", "Tsum app restarted");
};
Tsum.prototype.linkTsums = function (path) {
  if (!this.isRunning) {
    return;
  }
  const grabDuring = 10;
  const releaseDuring = 10;
  const counted = skillReadsChainCounter(this);
  const moveDuring = 10;
  for (let j = 0; j < path.length; j++) {
    const point = path[j];
    const x = Math.floor(
      this.playOffsetX +
        ((point.x + Config.tsumWidth / 2) * this.playWidth) /
          this.playResizeWidth,
    );
    const y = Math.floor(
      this.playOffsetY +
        ((point.y + Config.tsumWidth / 2) * this.playHeight) /
          this.playResizeHeight,
    );
    if (j === 0) {
      tapDown(x, y, grabDuring);
    }
    moveTo(x, y, moveDuring);
    if (j === path.length - 1) {
      if (counted) {
        this.sleep(ChainCounterConfig.settleMs);
        const count = chainCounterRead(this, chainRouteCentres(path));
        logInfo("board.chainDrawn", {
          chain: path.length,
          registered: count.value,
          dwellMs: moveDuring,
          counter: chainCountDetail(count),
        });
      }
      tapUp(x, y, releaseDuring);
    }
  }
};
Tsum.prototype.bubblePopChainLength = function () {
  const limit = skillMaxChain(this);
  const cap = limit > 0 ? limit : Infinity;
  return Math.min(GameBubbleConfig.minChainForPop, cap);
};
Tsum.prototype.bubblesHeldForFever = function () {
  if (this.holdBubblesLastFeverSec <= 0 || !gFever.active) {
    return false;
  }
  const remainingMs = this.feverRemainingMs();
  if (remainingMs > this.holdBubblesLastFeverSec * 1e3) {
    return false;
  }
  logDebug("bubble.held", {
    remainingMs,
    bubbles: this.gameBubbles ? this.gameBubbles.length : 0,
  });
  return true;
};
Tsum.prototype.holdBubblesAfterSkill = function (activatedAt) {
  this.bubbleHoldUntil = activatedAt + GameBubbleConfig.holdAfterSkillMs;
};
Tsum.prototype.bubblesHeldAfterSkill = function () {
  const remainingMs = this.bubbleHoldUntil - Date.now();
  if (remainingMs <= 0) {
    return false;
  }
  logDebug("bubble.heldAfterSkill", {
    remainingMs,
    bubbles: this.gameBubbles ? this.gameBubbles.length : 0,
  });
  return true;
};
Tsum.prototype.bubbleTapBudget = function () {
  if (skillClaimsBubbles(this)) {
    return 0;
  }
  if (this.bubblesHeldAfterSkill()) {
    return 0;
  }
  if (this.bubblesHeldForFever()) {
    return 0;
  }
  switch (this.bubbleStrategy) {
    case "all_mid_chain":
      return GameBubbleConfig.maxTapsMidChain;
    case "all_asap":
      return GameBubbleConfig.maxTapsAsap;
    default:
      return 1;
  }
};
function bubbleAges(bubbles) {
  const now = Date.now();
  const ages = [];
  for (let i = 0; i < bubbles.length; i++) {
    const seen = bubbles[i].firstSeen;
    ages.push(seen === undefined ? -1 : now - seen);
  }
  return ages;
}
Tsum.prototype.trackGameBubbles = function (bubbles) {
  const cfg = GameBubbleConfig;
  const now = Date.now();
  const known = this.bubbleSightings;
  const taken = [];
  for (let i = 0; i < bubbles.length; i++) {
    const b = bubbles[i];
    let best = -1;
    let bestD = cfg.matchRadius * cfg.matchRadius;
    for (let k = 0; k < known.length; k++) {
      if (taken[k] || known[k].popped) {
        continue;
      }
      const dx = known[k].x - b.x;
      const dy = known[k].y - b.y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = k;
      }
    }
    if (best >= 0) {
      taken[best] = true;
    }
    b.firstSeen = best >= 0 ? known[best].firstSeen : now;
    b.lastSeen = now;
  }
  const next = bubbles.slice();
  for (let k = 0; k < known.length; k++) {
    if (
      !taken[k] &&
      !known[k].popped &&
      now - (known[k].lastSeen || 0) <= cfg.sightingMemoryMs
    ) {
      next.push(known[k]);
    }
  }
  this.bubbleSightings = next;
};
Tsum.prototype.ripeGameBubbles = function (bubbles) {
  const cfg = GameBubbleConfig;
  const now = Date.now();
  const ripe = [];
  for (let i = 0; i < bubbles.length; i++) {
    const b = bubbles[i];
    const age =
      b.firstSeen === undefined ? cfg.unripeReleaseMs : now - b.firstSeen;
    if (age < cfg.minAgeMs) {
      continue;
    }
    if (
      age >= cfg.unripeReleaseMs ||
      b.near === undefined ||
      b.near >= cfg.minTsumsInBlast
    ) {
      ripe.push(b);
    }
  }
  ripe.sort(function (a, b) {
    return (b.near || 0) - (a.near || 0);
  });
  return ripe;
};
Tsum.prototype.popGameBubbles = function (limit) {
  const all = this.gameBubbles;
  if (!all || all.length === 0 || !this.isRunning) {
    return;
  }
  const cfg = GameBubbleConfig;
  const override = typeof limit === "number";
  const budget = override ? limit : this.bubbleTapBudget();
  if (budget <= 0) {
    return;
  }
  const bubbles = override ? all : this.ripeGameBubbles(all);
  const held = all.length - bubbles.length;
  const count = Math.min(bubbles.length, budget);
  if (count <= 0) {
    logDebug("bubble.unripe", {
      held,
      near: all.map(function (b) {
        return b.near || 0;
      }),
      age: bubbleAges(all),
    });
    return;
  }
  for (let i = 0; i < count; i++) {
    const b = bubbles[i];
    const x = Math.floor(
      this.playOffsetX + (b.x * this.playWidth) / this.playResizeWidth,
    );
    const y = Math.floor(
      this.playOffsetY + (b.y * this.playHeight) / this.playResizeHeight,
    );
    tap(x, y, cfg.tapDuring);
    b.popped = true;
  }
  logDebug("bubble.popped", { popped: count, seen: all.length, held });
  this.gameBubbles = [];
};
Tsum.prototype.link = function (paths, board) {
  let isBubble = false;
  for (const i in paths) {
    const path = paths[i];
    if (path.length >= 12) {
      isBubble = true;
    }
    this.linkTsums(path);
    if (path.length >= this.bubblePopChainLength()) {
      this.popGameBubbles();
    }
    const pops = skillPopBubblesAfterChain(this, path.length);
    if (pops > 0 && !this.bubblesHeldAfterSkill()) {
      this.popGameBubbles(pops);
    }
    if (this.maybeAutoTapSkill(board)) {
      break;
    }
  }
  return isBubble;
};
Tsum.prototype.clearAllBubbles = function (
  startDelay,
  endDelay,
  fromY,
  delayBetweenLines,
) {
  delayBetweenLines = delayBetweenLines || 0;
  if (typeof startDelay === "number" && startDelay > 0) {
    this.sleep(startDelay);
  }
  let fy = Button.gameBubblesFrom.y;
  if (typeof fromY == "number") {
    fy = fromY;
  }
  for (let by = fy; by <= Button.gameBubblesTo.y; by += 140) {
    for (
      let bx = Button.gameBubblesFrom.x;
      bx <= Button.gameBubblesTo.x;
      bx += 140
    ) {
      this.tap({ x: bx, y: by }, 10);
    }
    this.sleep(delayBetweenLines);
  }
  this.bubbleSightings = [];
  if (typeof endDelay === "number" && endDelay > 0) {
    this.sleep(endDelay);
  }
};
Tsum.prototype.sampleMyTsumColor = function () {
  const center = this.toRealXY(Button.gameSkill1.x, Button.gameSkill1.y);
  const sampleR = Math.max(4, Math.floor(40 * this.captureGameRatio));
  const x = Math.max(0, center.x - sampleR);
  const y = Math.max(0, center.y - sampleR);
  const img = getScreenshotModify(x, y, sampleR * 2, sampleR * 2, 40, 40, 100);
  try {
    smooth(img, 1, 7);
    smooth(img, 1, 22);
    convertColor(img, 40);
    let sumB = 0,
      sumG = 0,
      sumR = 0,
      count = 0;
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const c = getImageColor(img, 20 + dx, 20 + dy);
        sumB += c.b;
        sumG += c.g;
        sumR += c.r;
        count++;
      }
    }
    return chromaFeature({ b: sumB / count, g: sumG / count, r: sumR / count });
  } finally {
    releaseImage(img);
  }
};
const BoardScaleWindow = 9;
const BoardScaleMinReads = 3;
const BoardScaleMin = 0.6;
Tsum.prototype.updateBoardScale = function (grayImg) {
  if (this.boardScaleTrend === 0) {
    return;
  }
  const read = readBoardScale(grayImg, this.boardScaleTrend > 0);
  if (read === null) {
    return;
  }
  this.boardScaleReads.push(read);
  if (this.boardScaleReads.length > BoardScaleWindow) {
    this.boardScaleReads.shift();
  }
  if (this.boardScaleReads.length < BoardScaleMinReads) {
    return;
  }
  const median = Math.min(
    1,
    Math.max(BoardScaleMin, skillMedian(this.boardScaleReads)),
  );
  const scale = Math.round(median * 20) / 20;
  if (Math.sign(scale - Config.boardScale) !== this.boardScaleTrend) {
    return;
  }
  logInfo("board.scale", {
    from: Config.boardScale,
    to: scale,
    read: +read.toFixed(2),
  });
  Config.boardScale = scale;
};
var EdgeWash = {
  strip: 8,
  top: 20,
  bottom: 180,
  step: 2,
  percentile: 0.1,
  bright: 130,
  pollMs: 50,
  maxWaitMs: 800,
  backoffMs: 3e3,
};
let edgeWashPoints = null;
function edgeWashSamplePoints() {
  if (edgeWashPoints !== null) {
    return edgeWashPoints;
  }
  const c = EdgeWash;
  const size = Config.screenResize;
  const pts = [];
  for (const x0 of [0, size - c.strip]) {
    for (let y = c.top; y < c.bottom; y += c.step) {
      for (let x = x0; x < x0 + c.strip; x += c.step) {
        pts.push({ x, y });
      }
    }
  }
  edgeWashPoints = pts;
  return pts;
}
function edgeWashLevel(grayImg) {
  const colors = getImageColors(grayImg, edgeWashSamplePoints());
  const half = colors.length >> 1;
  const level = function (from) {
    const v = [];
    for (let i = from; i < from + half; i++) {
      v.push(colors[i].r);
    }
    v.sort(function (a, b) {
      return a - b;
    });
    return v[Math.floor(v.length * EdgeWash.percentile)];
  };
  return Math.min(level(0), level(half));
}
Tsum.prototype.waitOutEdgeWash = function (grayImg) {
  const c = EdgeWash;
  const first = edgeWashLevel(grayImg);
  if (first < c.bright || Date.now() < this.edgeWashBackoffUntil) {
    return false;
  }
  const start = Date.now();
  let level = first;
  while (
    this.isRunning &&
    level >= c.bright &&
    Date.now() - start < c.maxWaitMs
  ) {
    this.sleep(c.pollMs);
    const img = this.playScreenshotSquare();
    let gray = null;
    try {
      gray = buildBoardGray(img);
      level = edgeWashLevel(gray);
    } finally {
      if (gray !== null) {
        releaseImage(gray);
      }
      releaseImage(img);
    }
  }
  const timedOut = level >= c.bright;
  if (timedOut) {
    this.edgeWashBackoffUntil = Date.now() + c.backoffMs;
  }
  logDebug("board.edgeWash", {
    waitedMs: Date.now() - start,
    first,
    level,
    timedOut,
  });
  return true;
};
Tsum.prototype.scanBoardQuick = function () {
  const startTime = Date.now();
  let srcImg = this.playScreenshotSquare();
  const board = [];
  let grayImg = null;
  try {
    if (skillWatchScan(this, srcImg)) {
      releaseImage(srcImg);
      srcImg = this.playScreenshotSquare();
    }
    if (this.overloadPending) {
      this.overloadPending = false;
      if (!skillStillRunning(this)) {
        this.tap(Button.gameSkill1, 10);
      }
    }
    grayImg = buildBoardGray(srcImg);
    if (this.waitOutEdgeWash(grayImg)) {
      releaseImage(grayImg);
      grayImg = null;
      releaseImage(srcImg);
      srcImg = this.playScreenshotSquare();
      grayImg = buildBoardGray(srcImg);
    }
    if (skillScalesBoard(this)) {
      this.updateBoardScale(grayImg);
    }
    const points = findTsums(srcImg, grayImg);
    this.gameBubbles = findGameBubbles(grayImg, points);
    this.trackGameBubbles(this.gameBubbles);
    if (this.gameBubbles.length > 0) {
      logDebug("bubble.found", {
        bubbles: this.gameBubbles.length,
        near: this.gameBubbles.map(function (b) {
          return b.near || 0;
        }),
        age: bubbleAges(this.gameBubbles),
      });
    }
    logDebug("board.recognitionStart");
    const tcs = classifyTsums(points);
    tcs.sort(function (a, b) {
      return a.points.length > b.points.length ? -1 : 1;
    });
    logDebug("board.clusters", {
      clusters: function () {
        const out = [];
        for (let ci = 0; ci < tcs.length; ci++) {
          const distances = [];
          for (let cj = 0; cj < ci; cj++) {
            distances.push(Math.round(distance3D(tcs[ci], tcs[cj])));
          }
          const hsv = chromaToHsv({ b: tcs[ci].b, g: tcs[ci].g, r: tcs[ci].r });
          out.push({
            cluster: ci,
            n: tcs[ci].points.length,
            h: Math.round(hsv.b),
            s: Math.round(hsv.g),
            v: Math.round(hsv.r),
            contrast: Math.round(tcs[ci].contrast),
            peak: Math.round(tcs[ci].peak),
            distances,
          });
        }
        return out;
      },
    });
    const clusterSlots = skillClusterSlots(this);
    this.myTsumIdx = -1;
    if (skillMyTsumPriority(this)) {
      if (!this.myTsumColor) {
        const known = myTsumBoardColor(this.myTsum);
        this.myTsumColor = known
          ? chromaFeature(known)
          : this.sampleMyTsumColor();
        logDebug("board.myTsumColor", {
          color: this.myTsumColor,
          source: known ? "library" : "button",
          tsum: this.myTsum,
        });
      }
      let bestMyDist = MyTsumBoard.maxDistance;
      for (let ci = 0; ci < tcs.length && ci < clusterSlots; ci++) {
        const dMy = distance3D(tcs[ci], this.myTsumColor);
        if (dMy < bestMyDist) {
          bestMyDist = dMy;
          this.myTsumIdx = ci;
        }
      }
    }
    this.boardClusters = [];
    this.boardClusterSizes = [];
    for (const i in tcs) {
      if (+i >= clusterSlots) {
        break;
      }
      const tc = tcs[i];
      this.boardClusters.push(chromaToHsv({ b: tc.b, g: tc.g, r: tc.r }));
      this.boardClusterSizes.push(tc.points.length);
      const dbg = Config.colors[+i % Config.colors.length];
      for (const j in tc.points) {
        const p = tc.points[j];
        board.push({
          tsumIdx: i,
          x: p.x - Config.tsumWidth / 2,
          y: p.y - Config.tsumWidth / 2,
          local: p.local,
          contrast: p.contrast,
        });
        if (this.debug) {
          drawCircle(srcImg, p.x, p.y, 4, dbg[0], dbg[1], dbg[2], 0);
        }
      }
    }
    if (this.debug) {
      saveImage(
        srcImg,
        this.storagePath + "/tmp/" + ts.runTimes + "-boardImg.jpg",
      );
    }
  } finally {
    if (grayImg != null) {
      releaseImage(grayImg);
    }
    releaseImage(srcImg);
  }
  logDebug("board.recognized", { tsums: board.length });
  logDebug("board.recognitionTime", { durationMs: Date.now() - startTime });
  return board;
};
Tsum.prototype.checkGameItem = function () {
  const isItemsOn = [false, false, false, false, false, false, false];
  if (this.scoreItem) {
    isItemsOn[0] = true;
  }
  if (this.coinItem) {
    isItemsOn[1] = true;
  }
  if (this.expItem) {
    isItemsOn[2] = true;
  }
  if (this.timeItem) {
    isItemsOn[3] = true;
  }
  if (this.bubbleItem) {
    isItemsOn[4] = true;
  }
  if (this.uniqueTsumCount === 4) {
    isItemsOn[5] = true;
  }
  if (this.comboItem) {
    isItemsOn[6] = true;
  }
  for (let t = 0; t < 3; t++) {
    const img = this.screenshot();
    let isChange = false;
    try {
      for (let i = 0; i < Button.outGameItems.length; i++) {
        const c = this.getColor(img, Button.outGameItems[i]);
        if (c.b > 128) {
          if (isItemsOn[i]) {
            this.tap(Button.outGameItems[i]);
            isChange = true;
            this.sleep(500);
          }
        } else {
          if (!isItemsOn[i]) {
            this.tap(Button.outGameItems[i]);
            isChange = true;
            this.sleep(500);
          }
        }
      }
    } finally {
      releaseImage(img);
    }
    logDebug("play.bonusItemsToggled", { changed: isChange });
    if (!isChange) {
      break;
    }
    this.sleep(500);
  }
  logDebug("play.checkBonusItems", { itemsOn: isItemsOn });
};
const RoundStartWaitMs = 5e3;
const RoundStartPollMs = 100;
const RoundStartSettleMs = 2e3;
Tsum.prototype.awaitRoundStart = function () {
  const startedAt = Date.now();
  const deadline = startedAt + RoundStartWaitMs;
  let looks = 0;
  let left = false;
  let seen = null;
  while (this.isRunning && Date.now() < deadline) {
    const page = gPages.peek(1, 0);
    looks++;
    seen = page === null ? null : page.name;
    if (seen === "GamePlaying") {
      logDebug("play.boardUp", {
        ms: Date.now() - startedAt,
        looks,
        sawLeave: left,
      });
      this.settleBoard(RoundStartSettleMs);
      return true;
    }
    if (seen !== "StartPage") {
      left = true;
    }
    this.sleep(RoundStartPollMs);
  }
  logDebug("play.boardUpTimeout", {
    ms: Date.now() - startedAt,
    looks,
    sawLeave: left,
    saw: seen === null ? "nothing" : seen,
    stopped: !this.isRunning,
  });
  return false;
};
function isRoundOverPage(page) {
  return roundOverPages().indexOf(page) !== -1;
}
Tsum.prototype.confirmGameOver = function () {
  logInfo("play.confirmingGameOver", { graceMs: this.gameOverGraceMs });
  const startedAt = Date.now();
  const deadline = startedAt + this.gameOverGraceMs;
  let looks = 0;
  while (this.isRunning) {
    const page = gPages.detect(1, 0);
    looks++;
    if (page === "GamePlaying" || page === "GamePause") {
      logDebug("play.hudBack", { page, looks, idleMs: Date.now() - startedAt });
      return false;
    }
    if (isRoundOverPage(page)) {
      logInfo(
        "play.gameOverConfirmed",
        "Game over confirmed by a round-over page",
        { page, looks, idleMs: Date.now() - startedAt },
      );
      return true;
    }
    if (Date.now() > deadline) {
      logWarn(
        "play.gameOverAssumed",
        "Assumed game over: no recognisable screen within the grace window",
        {
          graceMs: this.gameOverGraceMs,
          lastPage: page,
          looks,
          idleMs: Date.now() - startedAt,
        },
      );
      return true;
    }
    this.sleep(250);
  }
  return true;
};
const HudMissesBeforeGameOver = 3;
const HudMissGraceMs = 1500;
Tsum.prototype.watchRoundEnd = function (hud) {
  const page = gPages.detect(1, 0, inRoundPages());
  const stillDebouncing =
    hud.misses < HudMissesBeforeGameOver ||
    Date.now() - hud.firstMissAt < HudMissGraceMs;
  if (page === "GamePlaying" || page === "GamePause") {
    hud.misses = 0;
    return page === "GamePause" ? 1 : 0;
  }
  if (!isRoundOverPage(page) && stillDebouncing) {
    if (hud.misses === 0) {
      hud.firstMissAt = Date.now();
    }
    hud.misses++;
    return 1;
  }
  const endedAt = hud.misses > 0 ? hud.firstMissAt : Date.now();
  hud.misses = 0;
  if (!this.confirmGameOver()) {
    return 0;
  }
  this.roundEndedAt = endedAt;
  logInfo("play.gameOver", {
    chains: this.runTimes,
    hudLostMs: Date.now() - endedAt,
  });
  this.emit("round.over", {
    id: this.roundUid,
    seconds: Math.round((endedAt - this.roundStartedAt) / 1e3),
  });
  return 2;
};
const DeadScanTolerancePx = 4;
const DeadScanStillFraction = 0.8;
const DeadScansBeforeFan = 4;
const DeadScanFanSettleMs = 1200;
const RoundCoastPollMs = 500;
const RoundCoastHeartbeatMs = 60 * 1e3;
function stopAfterActionOf(value) {
  return value === "pause" || value === "stop" ? value : "autoPlayOff";
}
Tsum.prototype.countGameTowardStop = function () {
  if (this.stopAfterGames <= 0 || !this.isRunning) {
    return false;
  }
  this.gamesTowardStop++;
  if (this.gamesTowardStop < this.stopAfterGames) {
    return false;
  }
  this.gamesTowardStop = 0;
  let action = this.stopAfterAction;
  if (action === "pause" && typeof pauseScript !== "function") {
    action = "autoPlayOff";
  }
  logInfo("play.gamesLimitReached", { games: this.stopAfterGames, action });
  switch (action) {
    case "stop":
      this.banner("Played " + this.stopAfterGames + " games: stopping", 5e3);
      requestStop();
      break;
    case "pause":
      this.banner("Played " + this.stopAfterGames + " games: pausing", 5e3);
      pauseScript();
      break;
    default:
      this.banner(
        "Played " + this.stopAfterGames + " games: Auto Play off",
        5e3,
      );
      if (gTaskController !== undefined) {
        gTaskController.removeTask("taskPlayGameQuick");
      }
  }
  return true;
};
Tsum.prototype.roundDelayRemainingMs = function () {
  const left = this.nextRoundAt - Date.now();
  return left > 0 ? left : 0;
};
Tsum.prototype.openRound = function () {
  if (!this.openingRound) {
    return;
  }
  this.openingRound = false;
  if (this.roundStartedAt !== 0) {
    return;
  }
  this.beginRoundStats();
  this.roundNumber++;
  this.emit("round.start", {
    id: this.roundUid,
    round: this.roundNumber,
    myTsum: this.myTsum,
    skill: statsSkillName(
      this.roundSettings ? this.roundSettings.skillType : this.skillType,
    ),
    build: this.gameBuild(),
    settings: statsSettingsPayload(this.roundSettings),
  });
};
Tsum.prototype.taskPlayGameQuick = function () {
  const waitMs = this.roundDelayRemainingMs();
  if (waitMs > 0) {
    logDebug("play.roundDelayWaiting", { remainingMs: waitMs });
    return;
  }
  if (this.nextRoundAt !== 0) {
    this.nextRoundAt = 0;
    logInfo("play.roundDelayOver");
  }
  if (this.yieldAsked) {
    const seen = gPages.peek(1, 0);
    if (
      seen === null ||
      (seen.name !== "GamePlaying" && seen.name !== "GamePause")
    ) {
      logInfo("unlock.nowYielded", { task: "playRound" });
      return;
    }
  }
  quickBarApplyPending(this);
  logBeginRound();
  logInfo("play.gameStart");
  this.openingRound = true;
  if (!gPages.navigate("GamePlaying", () => this.yieldAsked)) {
    this.openingRound = false;
    if (this.yieldAsked) {
      logInfo("unlock.nowYielded", { task: "playRound", stage: "navigating" });
    }
    return;
  }
  logInfo("play.gamingFast");
  this.openRound();
  this.roundStartedAt = Date.now();
  this.skillActivatedAt = 0;
  Config.boardScale = 1;
  this.boardScaleReads = [];
  this.boardScaleTrend = 0;
  this.runTimes = 0;
  this.myTsumColor = null;
  this.myTsumIdx = -1;
  this.myTsumCapSeen = false;
  this.overloadPending = false;
  lorcanaReset();
  let bubbleEvents = 0;
  let zeroPath = 0;
  const hud = { misses: 0, firstMissAt: 0 };
  let coastStartedAt = 0;
  let nextCoastBeatAt = 0;
  let drawnChain = null;
  let deadScans = 0;
  while (this.isRunning) {
    if (
      coastStartedAt === 0 &&
      this.maxRoundMs > 0 &&
      Date.now() - this.roundStartedAt >= this.maxRoundMs
    ) {
      const stopping = this.maxRoundAction === "stop";
      logWarn("play.roundTimeUp", {
        ranMs: Date.now() - this.roundStartedAt,
        capMs: this.maxRoundMs,
        action: this.maxRoundAction,
      });
      this.banner(
        stopping
          ? "Round time up: stopping"
          : "Round time up: letting the clock run out",
        5e3,
      );
      if (stopping) {
        requestStop();
        break;
      }
      coastStartedAt = Date.now();
      nextCoastBeatAt = coastStartedAt + RoundCoastHeartbeatMs;
    }
    if (coastStartedAt !== 0) {
      if (Date.now() >= nextCoastBeatAt) {
        logInfo("play.roundCoasting", {
          ranMs: Date.now() - this.roundStartedAt,
          coastedMs: Date.now() - coastStartedAt,
        });
        nextCoastBeatAt = Date.now() + RoundCoastHeartbeatMs;
      }
      this.sleep(RoundCoastPollMs);
      if (this.watchRoundEnd(hud) === 2) {
        break;
      }
      continue;
    }
    let board = this.scanBoardQuick();
    if (board == null) {
      break;
    }
    if (drawnChain !== null) {
      const held = boardStillHolds(board, drawnChain, DeadScanTolerancePx);
      if (held >= drawnChain.length * DeadScanStillFraction) {
        deadScans++;
        logDebug("board.deadScan", {
          held,
          chain: drawnChain.length,
          deadScans,
        });
      } else {
        deadScans = 0;
      }
      drawnChain = null;
    }
    if (deadScans >= DeadScansBeforeFan) {
      logWarn("board.stalled", { deadScans, tsums: board.length });
      this.tap(Button.fan, 60);
      this.tap(Button.fan, 60);
      deadScans = 0;
      this.settleBoard(DeadScanFanSettleMs);
      board = this.scanBoardQuick();
      if (board == null) {
        break;
      }
    }
    if (this.bubbleStrategy === "all_asap") {
      this.popGameBubbles();
    }
    logDebug("board.pathStart");
    let paths = calculatePaths(
      board,
      this.myTsumIdx,
      skillMyTsumPriority(this),
      skillMaxChain(this),
    );
    paths = skillOrderPaths(this, paths, board);
    const foundPaths = paths.length;
    paths = paths.splice(0, skillMaxChainsPerScan(this));
    this.maybeAutoTapSkill(board);
    const isBubble = this.link(paths, board);
    drawnChain = paths.length > 0 ? paths[0] : null;
    if (isBubble) {
      logDebug("bubble.generated");
      bubbleEvents++;
    }
    if (foundPaths < 3) {
      zeroPath++;
      if (zeroPath === 6) {
        if (this.useFan && !this.fanWouldBeWasted()) {
          this.tap(Button.fan, 60);
          this.tap(Button.fan, 60);
          drawnChain = null;
        }
        zeroPath = 0;
      }
    } else {
      zeroPath = 0;
    }
    while (this.useSkill(board)) {
      drawnChain = null;
      if (!skillSweepsBubbles(this.skillType)) {
        bubbleEvents++;
      } else {
        bubbleEvents = 0;
      }
      if (
        this.lorcanaCard &&
        !gLorcana.transformed &&
        !skillSweepsBubbles(this.skillType)
      ) {
        this.popLorcanaStoneBubble();
      }
    }
    this.lorcanaMaybeTapCard();
    if (
      this.bubbleStrategy === "all_asap" &&
      bubbleEvents >= 2 &&
      !skillClaimsBubbles(this) &&
      !this.bubblesHeldForFever() &&
      !this.bubblesHeldAfterSkill()
    ) {
      logDebug("bubble.cleared");
      bubbleEvents = 0;
      drawnChain = null;
      this.clearAllBubbles(
        0,
        0,
        (Button.gameBubblesFrom.y + Button.gameBubblesTo.y) / 2,
      );
    }
    if (this.useFan && this.runTimes % 4 === 3) {
      if (!this.fanWouldBeWasted()) {
        this.tap(Button.fan, 60);
        this.tap(Button.fan, 60);
        drawnChain = null;
      }
    }
    const look = this.watchRoundEnd(hud);
    if (look === 2) {
      break;
    }
    if (look === 1) {
      drawnChain = null;
      deadScans = 0;
    }
    this.runTimes++;
  }
  const roundSeconds =
    this.roundStartedAt && this.roundEndedAt
      ? Math.round((this.roundEndedAt - this.roundStartedAt) / 1e3)
      : 0;
  if (roundSeconds > 0) {
    this.runClock.rounds++;
    this.runClock.roundSec += roundSeconds;
  }
  this.finishRoundStats();
  const outcome = this.lastRound;
  this.emit("round.end", {
    id: this.roundUid,
    round: this.roundNumber,
    myTsum: this.myTsum,
    skill: statsSkillName(
      this.roundSettings ? this.roundSettings.skillType : this.skillType,
    ),
    build: this.gameBuild(),
    seconds: outcome === null ? roundSeconds : outcome.seconds,
    score: outcome === null ? null : outcome.score,
    baseCoins: outcome === null ? null : outcome.baseCoins,
    finalCoins: outcome === null ? null : outcome.finalCoins,
    medals: outcome === null ? null : outcome.medals,
    settings: statsSettingsPayload(this.roundSettings),
  });
  this.raiseMyTsumLevelCapIfPending();
  if (this.countGameTowardStop()) {
    return false;
  }
  if (this.roundDelayMs > 0) {
    this.nextRoundAt = Date.now() + this.roundDelayMs;
    const minutes = Math.round(this.roundDelayMs / 6e4);
    logInfo("play.roundDelayStarted", {
      delayMs: this.roundDelayMs,
      nextRoundAt: new Date(this.nextRoundAt).toISOString(),
    });
    this.banner("Next round in " + minutes + " min", 4e3);
  }
  return true;
};
const ReceiveAllSettleMs = 3e3;
Tsum.prototype.taskReceiveAllItems = function () {
  if (roundInProgress()) {
    return;
  }
  logInfo("page.friends");
  gPages.navigate("MailBox");
  logInfo("gifts.receiveAll");
  this.tap(Button.outReceiveAll);
  this.settleScreen(ReceiveAllSettleMs);
  this.fetchAllMails();
  this.settleScreen(ReceiveAllSettleMs);
  this.tap(Button.outReceiveClose);
  this.settleScreen(ReceiveAllSettleMs);
  this.tap(Button.outClose);
  gPages.navigate("FriendPage");
  logInfo("gifts.allReceived");
};
Tsum.prototype.fetchAllMails = function () {
  const intlOkButton = Button.outReceiveOk;
  const jpOkButton = Button.outReceiveAllOkJP;
  const img = this.screenshot();
  try {
    if (this.isOnScreenshot(img, intlOkButton, 35)) {
      this.tap(intlOkButton);
    } else if (this.isOnScreenshot(img, jpOkButton, 35)) {
      if (
        this.keepRuby &&
        this.isOnScreenshot(img, Button.outReceiveAllRubiesEnabledJP)
      ) {
        this.tap(Button.outReceiveAllRubiesEnabledJP);
        this.sleep(500);
      }
      if (this.isOnScreenshot(img, Button.outReceiveAllHeartsDisabledJP)) {
        this.tap(Button.outReceiveAllHeartsDisabledJP);
        this.sleep(500);
      }
      this.tap(jpOkButton);
    } else {
      logError(
        "gifts.noOkButton",
        "No OK button found on the receive-all screen",
      );
      this.exitUnknownPage();
    }
  } finally {
    releaseImage(img);
  }
};
Tsum.prototype.skipAd = function () {
  this.tap(Button.outReceiveOne);
  this.sleep(1e3);
  if (
    gPages.matches("ReceiveSkillTicket") ||
    gPages.matches("ReceivePremiumTicket")
  ) {
    logInfo("gifts.ticketReceived", "Receive ticket");
    this.tap(Button.outReceiveOk);
  } else {
    logInfo("gifts.adIgnored", "Ignore ad");
    if (Config.debugLogs) {
      const img = this.screenshot();
      try {
        saveImage(
          img,
          this.storagePath + "/tmp/" + this.runTimes + "-detectedAd.jpg",
        );
      } finally {
        releaseImage(img);
      }
    }
    this.sleep(4e3);
    this.tap({ x: 462, y: 1095 });
    this.sleep(4e3);
    this.tap({ x: 172, y: 1220 });
    this.sleep(2e3);
    this.tap({ x: 556, y: 1417 });
  }
};
const MailNoRow = -1e5;
const MailAllSkipped = -2e5;
Tsum.prototype.readMailRows = function (img) {
  const col = MailList.buttonColumn;
  const points = [];
  for (let y = col.fromY; y <= col.toY; y += col.step) {
    points.push({ x: col.x, y });
  }
  const read = this.getColors(img, points);
  const home = Button.outReceiveOne.y + MailList.buttonCentreDy;
  const rows = [];
  let from = -1;
  for (let i = 0; i <= points.length; i++) {
    if (
      i < points.length &&
      isSameColor(Button.outReceiveOne.color, read[i], 35)
    ) {
      if (from < 0) {
        from = points[i].y;
      }
      continue;
    }
    if (from < 0) {
      continue;
    }
    const to = points[i - 1].y;
    const clipped = from <= points[0].y || to >= points[points.length - 1].y;
    if (!clipped && to - from >= MailList.minButtonRun) {
      rows.push((from + to) / 2 - home);
    }
    from = -1;
  }
  return rows;
};
Tsum.prototype.mailRowToOpen = function (img) {
  const rows = this.readMailRows(img);
  const skips = [];
  if (this.skipMedals) {
    skips.push({
      badge: Button.outReceiveOneMedal,
      event: "gifts.receiveOne.skipMedal",
    });
  }
  if (this.keepRuby) {
    skips.push({
      badge: Button.outReceiveOneRuby,
      event: "gifts.receiveOne.skipRuby",
    });
  }
  const deepestProbe = Math.max(
    Button.outReceiveOneMedal.y,
    Button.outReceiveOneRuby.y,
    Button.outReceiveOneAd.y,
  );
  let underBar = false;
  const wanted = [];
  const points = [];
  for (let i = 0; i < rows.length; i++) {
    if (rows[i] < -MailList.rowPitch / 2) {
      continue;
    }
    if (deepestProbe + rows[i] > MailList.buttonColumn.toY) {
      logDebug("gifts.receiveOne.rowUnderBar", { offset: rows[i] });
      underBar = true;
      continue;
    }
    wanted.push(rows[i]);
    for (let j = 0; j < skips.length; j++) {
      points.push({ x: skips[j].badge.x, y: skips[j].badge.y + rows[i] });
    }
  }
  if (wanted.length === 0) {
    return underBar ? MailAllSkipped : MailNoRow;
  }
  const badges = this.getColors(img, points);
  for (let i = 0; i < wanted.length; i++) {
    let skipped = false;
    for (let j = 0; j < skips.length && !skipped; j++) {
      skipped = isSameColor(
        skips[j].badge.color,
        badges[i * skips.length + j],
        35,
      );
      if (skipped) {
        logDebug(skips[j].event, { offset: wanted[i] });
      }
    }
    if (!skipped) {
      return wanted[i];
    }
  }
  return MailAllSkipped;
};
Tsum.prototype.scrollMailList = function () {
  const moved = this.dragList(
    MailList.scroll.x,
    MailList.scroll.path,
    MailList.scroll.settleMs,
    MailList.sample,
  );
  logDebug("gifts.mailScrolled", { moved, needed: MailList.sample.minMoved });
  return moved >= MailList.sample.minMoved;
};
Tsum.prototype.taskReceiveOneItem = function () {
  if (roundInProgress()) {
    return;
  }
  logInfo("page.friends");
  gPages.navigate("FriendPage");
  this.sleep(1e3);
  this.tap(Button.outReceive);
  logInfo("gifts.receiveOneByOne");
  this.sleep(1e3);
  let receivedCount = 0;
  let receiveCheckLimit = 1;
  let pickedUp = false;
  let receiveTime = Date.now();
  let timeoutCounter = 0;
  const maxTimeoutCount = 100;
  let receivedHeartWithoutCoins = 0;
  const skipping = this.skipMedals || this.keepRuby;
  let mailScrolled = false;
  let mailScrolls = 0;
  while (this.isRunning && timeoutCounter < maxTimeoutCount) {
    if (this.yieldAsked) {
      logInfo("unlock.nowYielded", { task: "receiveOneItem" });
      this.tap(Button.outClose);
      break;
    }
    let img = this.screenshot();
    let isItem, isNonItem, isAd, isOk, isOk2, isTimeout, isHeartWithoutCoins;
    let rowOffset = 0;
    try {
      const p = this.getColors(img, [
        Button.outReceiveOne,
        Button.outReceiveOneAd,
        Button.outReceiveOk,
        Button.outReceiveItemSetOk,
        Button.outReceiveTimeout,
      ]);
      isItem = isSameColor(Button.outReceiveOne.color, p[0], 35);
      isNonItem = isSameColor(Button.outReceiveOne.color2, p[0], 35);
      isAd = isSameColor(Button.outReceiveOneAd.color, p[1], 35);
      isOk = isSameColor(Button.outReceiveOk.color, p[2], 35);
      isOk2 = isSameColor(Button.outReceiveItemSetOk.color, p[3], 35);
      isTimeout = isSameColor(Button.outReceiveTimeout.color, p[4], 35);
      isHeartWithoutCoins = gPages.matches("ReceiveHeartWithoutCoins");
      if (skipping && (isItem || (mailScrolled && gPages.matches("MailBox")))) {
        rowOffset = this.mailRowToOpen(img);
        if (rowOffset === MailNoRow) {
          isItem = false;
        } else if (rowOffset !== MailAllSkipped) {
          isItem = true;
          isNonItem = false;
          const row = this.getColors(img, [
            {
              x: Button.outReceiveOneAd.x,
              y: Button.outReceiveOneAd.y + rowOffset,
            },
          ]);
          isAd = isSameColor(Button.outReceiveOneAd.color, row[0], 35);
        }
      }
      logDebug("gifts.receiveOne.probe", {
        isItem,
        isNonItem,
        isAd,
        isOk,
        isTimeout,
        rowOffset,
        timeoutCounter,
      });
    } finally {
      releaseImage(img);
    }
    if (rowOffset === MailAllSkipped) {
      if (mailScrolls < MailList.maxScrolls && this.scrollMailList()) {
        mailScrolls++;
        mailScrolled = true;
        timeoutCounter = 0;
        receiveTime = Date.now();
        continue;
      }
      logInfo("gifts.receiveOne.skippedOnly", {
        receivedCount,
        scrolls: mailScrolls,
      });
      this.tap(Button.outClose);
      gPages.navigate("FriendPage");
      break;
    }
    if (isItem) {
      if (isAd) {
        logDebug("gifts.receiveOne.handleAd");
        this.skipAd();
        this.sleep(2e3);
        continue;
      }
      if (receivedHeartWithoutCoins > 2) {
        if (receivedCount <= 5 + receivedHeartWithoutCoins) {
          this.sleep(2e3);
          logDebug("gifts.receiveOne.receiveAll", { receivedCount });
          this.taskReceiveAllItems();
          this.tap(Button.outReceive);
          this.sleep(1500);
        }
        logDebug("gifts.receiveOne.closing", { receivedHeartWithoutCoins });
        this.tap(Button.outClose);
        receivedHeartWithoutCoins = 0;
        this.tap(Button.outClose);
        gPages.navigate("FriendPage");
        this.sleep(500);
        receivedCount = 0;
        pickedUp = true;
        timeoutCounter = 0;
        logInfo("gifts.checkUnreceived", { reason: "heartsWithoutCoins" });
        this.sleep(500);
        this.tap(Button.outReceive);
        this.sleep(1500);
      } else {
        pickedUp = true;
        this.tap({
          x: Button.outReceiveOne.x,
          y: Button.outReceiveOne.y + rowOffset,
        });
        this.sleep(200);
        timeoutCounter = 0;
      }
    } else if (isTimeout) {
      logDebug("gifts.receiveOne.timeout");
      logInfo("gifts.receiveAgain");
      this.tap(Button.outReceiveOk);
      this.sleep(1e3);
      timeoutCounter = 0;
    } else if (isOk || isOk2) {
      this.sleep(100);
      if (isOk) {
        logDebug("gifts.receiveOne.ok", { button: "outReceiveOk" });
        this.tap(Button.outReceiveOk);
      } else {
        logDebug("gifts.receiveOne.ok", { button: "outReceiveItemSetOk" });
        this.tap(Button.outReceiveItemSetOk);
      }
      if (pickedUp) {
        this.record["hearts_count"].receivedCount++;
        receivedCount++;
        mailScrolls = 0;
        this.saveRecord();
      }
      pickedUp = false;
      timeoutCounter = 0;
      if (this.claimAllWithoutCoins && isHeartWithoutCoins)
        receivedHeartWithoutCoins++;
    } else {
      logDebug("gifts.receiveOne.fetchedAllSoFar");
      this.tap(Button.outReceiveClose);
    }
    this.sleep(200);
    if (!isNonItem) {
      receiveTime = Date.now();
    }
    if (Date.now() - receiveTime > 3e3) {
      logDebug("gifts.receiveOne.idle", { idleMs: Date.now() - receiveTime });
      this.tap(Button.outClose);
      gPages.navigate("FriendPage");
      this.sleep(500);
      if (receivedCount === 0 || receiveCheckLimit >= this.receiveCheckLimit) {
        logInfo("gifts.completed", {
          receivedCount,
          checks: receiveCheckLimit,
          checkLimit: this.receiveCheckLimit,
        });
        break;
      } else {
        receiveCheckLimit++;
        receivedCount = 0;
        pickedUp = true;
        timeoutCounter = 0;
        logInfo("gifts.checkUnreceived", {
          reason: "nextCheckCycle",
          checks: receiveCheckLimit,
        });
        this.sleep(500);
        this.tap(Button.outReceive);
        this.sleep(1500);
      }
    }
    timeoutCounter++;
    if (timeoutCounter % 10 === 0) {
      logInfo("gifts.receiveOne.waiting", "Still waiting on the gift screen", {
        timeoutCounter,
        maxTimeoutCount,
      });
    }
  }
  if (maxTimeoutCount <= timeoutCounter) {
    logWarn(
      "gifts.receiveOne.stuck",
      "Stuck on the gift screen; trying to exit",
      { timeoutCounter, maxTimeoutCount },
    );
    this.exitUnknownPage();
    this.sleep(1e3);
    if (gPages.detect() === "unknown") {
      logWarn(
        "gifts.receiveOne.stuckRetry",
        "Still stuck; last attempt to exit",
      );
      this.exitUnknownPage();
      this.sleep(1e3);
    }
  }
};
const HeartDialogPolls = 8;
const HeartToastPolls = 12;
const HeartRowTolerance = 60;
const HeartPageMaxSends = 8;
const HeartStepSettleMs = 1500;
const HeartOkPresses = 3;
const HeartOkLostPolls = 3;
const HeartNoToastPolls = 6;
const HeartSweepMaxScreenfuls = 300;
Tsum.prototype.friendPageGoToSelf = function () {
  logDebug("hearts.goToSelf.start");
  gPages.navigate("ProfilePage");
  gPages.navigate("FriendPage");
  tap(0, 0, 20);
  this.sleep(1e3);
  logDebug("hearts.goToSelf.done");
};
Tsum.prototype.readHeartColumn = function (img) {
  const points = [];
  for (let y = HeartColumn.fromY; y <= HeartColumn.toY; y += HeartColumn.step) {
    points.push({ x: HeartColumn.x, y });
  }
  const scan = this.getColors(img, points);
  const hearts = [];
  let start = -1;
  for (let i = 0; i <= scan.length; i++) {
    const pink =
      i < scan.length &&
      isSameColor(HeartColumn.color, scan[i], HeartColumn.threshold);
    if (pink) {
      if (start < 0) {
        start = i;
      }
      continue;
    }
    if (start >= 0) {
      const top = points[start].y;
      const bottom = points[i - 1].y;
      if (bottom - top + HeartColumn.step >= HeartColumn.minRun) {
        hearts.push({ x: HeartColumn.x, y: Math.floor((top + bottom) / 2) });
      }
      start = -1;
    }
  }
  return hearts;
};
Tsum.prototype.friendRowScoreIsZero = function (img, heart) {
  const y = heart.y + HeartColumn.scoreOffsetY;
  const points = [];
  for (
    let x = Button.outFriendScoreFrom.x;
    x <= Button.outFriendScoreTo.x;
    x += 20
  ) {
    points.push({ x, y });
  }
  const row = this.getColors(img, points);
  for (let i = 0; i < row.length; i++) {
    if (!isSameColor(Button.outFriendScoreFrom.color, row[i], 40)) {
      return false;
    }
  }
  return true;
};
Tsum.prototype.heartRowSent = function (heart) {
  const img = this.screenshot();
  let ys;
  try {
    ys = this.readHeartColumn(img).map((h) => h.y);
  } finally {
    releaseImage(img);
  }
  return !heartRefused(ys, heart);
};
Tsum.prototype.waitForHeartPage = function (want, polls, abortOn, sentRow) {
  let page = "unknown";
  for (let i = 0; i < polls && this.isRunning; i++) {
    page = gPages.detect(1, 300, heartSweepPages());
    if (page === want) {
      return page;
    }
    if (abortOn !== undefined && page === abortOn && i >= HeartOkLostPolls) {
      return page;
    }
    if (
      sentRow !== undefined &&
      page === "FriendPage" &&
      i >= HeartNoToastPolls &&
      this.heartRowSent(sentRow)
    ) {
      return page;
    }
    if (page === "FriendInfo") {
      this.tap(Page.FriendInfo.back);
    } else if (page === "Received") {
      this.tap(Page.Received.back);
    }
    this.sleep(250);
  }
  return page;
};
Tsum.prototype.sendOneHeart = function (heart) {
  this.tap(heart);
  this.settleScreen(HeartStepSettleMs);
  if (this.waitForHeartPage("GiftHeart", HeartDialogPolls) !== "GiftHeart") {
    logDebug("hearts.sendStep", { step: "noGiftDialog", y: heart.y });
    return false;
  }
  let page = "unknown";
  for (let press = 1; press <= HeartOkPresses; press++) {
    this.tap(Page.GiftHeart.next);
    this.settleScreen(HeartStepSettleMs);
    page = this.waitForHeartPage(
      "HeartSent",
      HeartToastPolls,
      "GiftHeart",
      heart,
    );
    if (page !== "GiftHeart") {
      break;
    }
    logDebug("hearts.sendStep", { step: "okLost", y: heart.y, press });
  }
  if (page === "FriendPage" && this.heartRowSent(heart)) {
    logDebug("hearts.sendStep", { step: "sentNoToast", y: heart.y });
    return true;
  }
  if (page !== "HeartSent") {
    logWarn("hearts.noToast", "Pressed OK but never saw the confirmation", {
      y: heart.y,
      stoppedOn: page,
    });
    return false;
  }
  this.tap(Page.HeartSent.back);
  this.settleScreen(HeartStepSettleMs);
  return true;
};
function heartRefused(refused, heart) {
  for (let i = 0; i < refused.length; i++) {
    if (Math.abs(refused[i] - heart.y) < HeartRowTolerance) {
      return true;
    }
  }
  return false;
}
Tsum.prototype.sendHeartsOnPage = function (stopAtZeroScore) {
  const result = { sent: 0, zeroScore: false };
  const refused = [];
  let toastChecked = false;
  while (this.mayContinue() && result.sent < HeartPageMaxSends) {
    const img = this.screenshot();
    let hearts;
    let zero = false;
    try {
      hearts = this.readHeartColumn(img);
      if (stopAtZeroScore && hearts.length !== 0) {
        zero = this.friendRowScoreIsZero(img, hearts[0]);
      }
    } finally {
      releaseImage(img);
    }
    if (zero) {
      result.zeroScore = true;
      return result;
    }
    let next = null;
    for (let i = 0; i < hearts.length; i++) {
      if (!heartRefused(refused, hearts[i])) {
        next = hearts[i];
        break;
      }
    }
    if (next === null) {
      if (result.sent !== 0 && !toastChecked) {
        toastChecked = true;
        this.settleScreen(HeartStepSettleMs);
        if (gPages.detect(1, 300, heartSweepPages()) === "HeartSent") {
          logDebug("hearts.sendStep", { step: "lateToast" });
          this.tap(Page.HeartSent.back);
          this.settleScreen(HeartStepSettleMs);
          continue;
        }
      }
      return result;
    }
    logDebug("hearts.sendAttempt", { y: next.y, onPage: hearts.length });
    if (this.sendOneHeart(next)) {
      result.sent++;
      this.record["hearts_count"].sentCount++;
    } else {
      refused.push(next.y);
      gPages.navigate("FriendPage");
    }
  }
  return result;
};
Tsum.prototype.scrollFriendList = function (down) {
  const moved = this.dragList(
    HeartScrollPath.x,
    down ? HeartScrollPath.down : HeartScrollPath.up,
    HeartScrollPath.settleMs,
    FriendListSample,
  );
  logDebug("hearts.scrolled", {
    down,
    moved,
    needed: FriendListSample.minMoved,
  });
  return moved >= FriendListSample.minMoved;
};
Tsum.prototype.outOfHeartTime = function (startTime) {
  if (this.sendHeartMaxDuring === 0) {
    return false;
  }
  const elapsed = Date.now() - startTime;
  if (elapsed <= this.sendHeartMaxDuring) {
    return false;
  }
  logInfo("hearts.timeUp", {
    elapsedMs: elapsed,
    budgetMs: this.sendHeartMaxDuring,
  });
  return true;
};
Tsum.prototype.sweepHearts = function (down, startTime) {
  let screenfuls = 0;
  while (this.isRunning) {
    if (gPages.detect(1, 500, heartSweepPages()) !== "FriendPage") {
      gPages.navigate("FriendPage");
      if (!this.isRunning) {
        return false;
      }
    }
    const page = this.sendHeartsOnPage(down && !this.sentToZero);
    screenfuls++;
    if (page.sent !== 0) {
      logInfo("hearts.screenful", { down, sent: page.sent, screenfuls });
      this.saveRecord();
    } else {
      logDebug("hearts.screenful", { down, sent: 0, screenfuls });
    }
    if (page.zeroScore) {
      logInfo("hearts.zeroScore", { screenfuls });
      return true;
    }
    if (this.yieldAsked) {
      logInfo("unlock.nowYielded", { task: "sendHearts", screenfuls });
      return false;
    }
    if (this.outOfHeartTime(startTime)) {
      return false;
    }
    if (!this.scrollFriendList(down)) {
      logInfo("hearts.listEnd", { down, screenfuls });
      return true;
    }
    if (screenfuls >= HeartSweepMaxScreenfuls) {
      logWarn(
        "hearts.sweepTooLong",
        "The list keeps moving; ending this half anyway",
        { down, screenfuls },
      );
      return true;
    }
  }
  return false;
};
Tsum.prototype.taskSendHearts = function () {
  if (roundInProgress()) {
    return;
  }
  logInfo("page.friends");
  gPages.navigate("FriendPage");
  logInfo("hearts.sendStart");
  const startTime = Date.now();
  if (this.sendHeartMaxDuring === 0) {
    this.sendHeartsDownwards = true;
    this.friendPageGoToSelf();
  }
  while (this.isRunning) {
    if (!this.sweepHearts(this.sendHeartsDownwards, startTime)) {
      logDebug("hearts.sendTask.unfinished", {
        downwards: this.sendHeartsDownwards,
      });
      return;
    }
    if (!this.sendHeartsDownwards) {
      this.sendHeartsDownwards = true;
      break;
    }
    if (!this.mayContinue()) {
      logInfo("unlock.nowYielded", { task: "sendHearts", at: "halfTurn" });
      return;
    }
    this.sendHeartsDownwards = false;
    this.friendPageGoToSelf();
  }
  logInfo("hearts.sendDone");
};
Tsum.prototype.readRecord = function () {
  logInfo("hearts.readRecords");
  const recordFile = this.storagePath + "/" + Config.recordDir + "/record.txt";
  const txt = readFile(recordFile);
  if (txt !== undefined && txt !== "") {
    this.record = JSON.parse(txt);
  }
};
Tsum.prototype.saveRecord = function () {
  logInfo("hearts.saveRecords");
  const recordFile = this.storagePath + "/" + Config.recordDir + "/record.txt";
  writeFile(recordFile, JSON.stringify(this.record));
};
const UnlockMaxPages = 40;
const UnlockMaxRaises = 200;
const UnlockMaxMisses = 3;
const UnlockRewindMaxPages = 400;
const UnlockRewindBurst = 4;
const UnlockRewindTapMs = 250;
const UnlockDialogWaitMs = 4e3;
const UnlockConfirmWaitMs = 8e3;
const UnlockReturnWaitMs = 6e3;
const UnlockGridLoadMs = 5e3;
const UnlockPollRestMs = 300;
const UnlockSortAttempts = 3;
const UnlockSettleMs = 2e3;
const UnlockOptionSettleMs = 1500;
const UnlockSelectSettleMs = 2e3;
const UnlockPageTurnSettleMs = 2500;
const UnlockToastSettleMs = 1500;
const UnlockMyTsumLookMs = 3e3;
const UnlockMyTsumLookRestMs = 250;
const UnlockMyTsumRetryMs = 30 * 60 * 1e3;
Tsum.prototype.awaitPage = function (page, timeoutMs, event) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (gPages.matches(page)) {
      this.settleScreen(UnlockSettleMs);
      return true;
    }
    if (!this.isRunning) {
      return false;
    }
    if (Date.now() >= deadline) {
      const seen = gPages.peek(1, 500);
      logWarn(
        event === undefined ? "unlock.pageMissed" : event,
        "Waited for a screen that did not come",
        {
          want: page,
          saw: seen === null ? "nothing" : seen.name,
          waitedMs: timeoutMs,
        },
      );
      return false;
    }
    this.sleep(UnlockPollRestMs);
  }
};
Tsum.prototype.readCollectionSort = function () {
  const orders = Object.keys(CollectionSortDialog.buttons);
  const samples = CollectionSortDialog.selectedSamples;
  const points = [];
  for (let i = 0; i < orders.length; i++) {
    const button = CollectionSortDialog.buttons[orders[i]];
    for (let j = 0; j < samples.length; j++) {
      points.push({ x: button.x + samples[j].dx, y: button.y + samples[j].dy });
    }
  }
  let selected = null;
  let gold = 0;
  const img = this.screenshot();
  try {
    const read = this.getColors(img, points);
    for (let i = 0; i < orders.length; i++) {
      let votes = 0;
      for (let j = 0; j < samples.length; j++) {
        if (
          isSameColor(
            CollectionSortDialog.selectedColor,
            read[i * samples.length + j],
            CollectionSortDialog.selectedDiff,
          )
        ) {
          votes++;
        }
      }
      if (votes >= CollectionSortDialog.selectedVotes) {
        selected = orders[i];
        gold++;
      }
    }
  } finally {
    releaseImage(img);
  }
  logDebug("unlock.sortRead", { order: selected, gold });
  return gold === 1 ? selected : null;
};
Tsum.prototype.readCollectionOwnedOnly = function () {
  const d = CollectionSortDialog;
  const points = [];
  for (let i = 0; i < d.ownedOnlySamples.length; i++) {
    points.push({
      x: d.ownedOnly.x + d.ownedOnlySamples[i].dx,
      y: d.ownedOnly.y + d.ownedOnlySamples[i].dy,
    });
  }
  const img = this.screenshot();
  try {
    const read = this.getColors(img, points);
    for (let i = 0; i < read.length; i++) {
      if (!isSameColor(d.ownedOnlyColor, read[i], d.ownedOnlyDiff)) {
        return false;
      }
    }
    return true;
  } finally {
    releaseImage(img);
  }
};
Tsum.prototype.sortCollection = function (order, ownedOnly) {
  this.tap(Button.outTsumSortOrder);
  if (!this.awaitPage("TsumSortOrder", UnlockDialogWaitMs)) {
    logWarn("unlock.sortFailed", "The Change Order dialog did not open", {
      order,
    });
    return null;
  }
  let previous = this.readCollectionSort();
  if (previous === null) {
    this.sleep(UnlockPollRestMs);
    previous = this.readCollectionSort();
  }
  if (previous === null) {
    logWarn(
      "unlock.sortUnread",
      "Could not tell which order the collection was in; it will stay on the new one",
      { order },
    );
    previous = order;
  }
  if (previous !== order) {
    let taken = false;
    for (let i = 0; i < UnlockSortAttempts && !taken && this.isRunning; i++) {
      this.tap(CollectionSortDialog.buttons[order]);
      this.settleScreen(UnlockOptionSettleMs);
      taken = this.readCollectionSort() === order;
    }
    if (!taken) {
      logWarn(
        "unlock.sortNotTaken",
        "The collection would not take the order it was asked for",
        {
          order,
          previous,
          attempts: UnlockSortAttempts,
          stopped: !this.isRunning,
        },
      );
      this.tap(Page.TsumSortOrder.back);
      return null;
    }
  }
  let wasOwnedOnly = null;
  if (ownedOnly !== undefined) {
    wasOwnedOnly = this.readCollectionOwnedOnly();
    let set = wasOwnedOnly === ownedOnly;
    for (let i = 0; i < UnlockSortAttempts && !set && this.isRunning; i++) {
      this.tap(CollectionSortDialog.ownedOnly);
      this.settleScreen(UnlockOptionSettleMs);
      set = this.readCollectionOwnedOnly() === ownedOnly;
    }
    if (!set) {
      logWarn(
        "tsumList.ownedOnlyNotSet",
        'Could not set "Show owned Tsums only"',
        { want: ownedOnly },
      );
    }
  }
  this.tap(Page.TsumSortOrder.back);
  if (!this.awaitPage("TsumsPage", UnlockDialogWaitMs)) {
    logWarn(
      "unlock.sortFailed",
      "The collection did not come back after Close",
      { order },
    );
    return null;
  }
  logDebug("unlock.sorted", { order, previous, ownedOnly: wasOwnedOnly });
  return { order: previous, ownedOnly: wasOwnedOnly };
};
Tsum.prototype.restoreCollectionSort = function (previous, current) {
  if (
    (previous.order === current && previous.ownedOnly === null) ||
    !this.isRunning
  ) {
    return;
  }
  if (!this.awaitPage("TsumsPage", UnlockReturnWaitMs)) {
    gPages.navigate("TsumsPage");
  }
  const ownedOnly =
    previous.ownedOnly === null ? undefined : previous.ownedOnly;
  if (this.sortCollection(previous.order, ownedOnly) !== null) {
    logInfo("unlock.sortRestored", {
      order: previous.order,
      ownedOnly: previous.ownedOnly,
    });
  }
};
Tsum.prototype.collectionAtFirstPage = function () {
  const offsets = CollectionGrid.prevPageSamples;
  const points = [];
  for (let i = 0; i < offsets.length; i++) {
    points.push({
      x: CollectionGrid.prevPage.x + offsets[i].dx,
      y: CollectionGrid.prevPage.y + offsets[i].dy,
    });
  }
  let votes = 0;
  const img = this.screenshot();
  try {
    const read = this.getColors(img, points);
    for (let i = 0; i < read.length; i++) {
      if (
        isSameColor(
          CollectionGrid.prevPageColor,
          read[i],
          CollectionGrid.prevPageDiff,
        )
      ) {
        votes++;
      }
    }
  } finally {
    releaseImage(img);
  }
  return votes < CollectionGrid.prevPageVotes;
};
Tsum.prototype.collectionAtLastPage = function () {
  const offsets = CollectionGrid.nextPageSamples;
  const points = [];
  for (let i = 0; i < offsets.length; i++) {
    points.push({
      x: CollectionGrid.nextPage.x + offsets[i].dx,
      y: CollectionGrid.nextPage.y + offsets[i].dy,
    });
  }
  let votes = 0;
  const img = this.screenshot();
  try {
    const read = this.getColors(img, points);
    for (let i = 0; i < read.length; i++) {
      if (
        isSameColor(
          CollectionGrid.prevPageColor,
          read[i],
          CollectionGrid.prevPageDiff,
        )
      ) {
        votes++;
      }
    }
  } finally {
    releaseImage(img);
  }
  return votes < CollectionGrid.prevPageVotes;
};
Tsum.prototype.collectionLoadingCards = function () {
  const cells = CollectionGrid.cells;
  const samples = CollectionGrid.loadingSamples;
  const points = [];
  for (let i = 0; i < cells.length; i++) {
    for (let j = 0; j < samples.length; j++) {
      points.push({
        x: cells[i].x + samples[j].dx,
        y: cells[i].y + samples[j].dy,
      });
    }
  }
  let loading = 0;
  const img = this.screenshot();
  try {
    const read = this.getColors(img, points);
    for (let i = 0; i < cells.length; i++) {
      let hits = 0;
      for (let j = 0; j < samples.length; j++) {
        if (
          isSameColor(
            CollectionGrid.loadingColor,
            read[i * samples.length + j],
            CollectionGrid.loadingDiff,
          )
        ) {
          hits++;
        }
      }
      if (hits === samples.length) {
        loading++;
      }
    }
  } finally {
    releaseImage(img);
  }
  return loading;
};
Tsum.prototype.awaitCollectionLoaded = function () {
  const startedAt = Date.now();
  let loading = this.collectionLoadingCards();
  while (this.isRunning && loading >= CollectionGrid.loadingCards) {
    if (Date.now() - startedAt >= UnlockGridLoadMs) {
      logWarn(
        "unlock.gridStillLoading",
        "The collection was still loading its cards",
        { loading, waitedMs: Date.now() - startedAt },
      );
      return false;
    }
    this.sleep(UnlockPollRestMs);
    loading = this.collectionLoadingCards();
  }
  logDebug("unlock.gridLoaded", { ms: Date.now() - startedAt });
  return true;
};
Tsum.prototype.rewindCollection = function () {
  this.awaitCollectionLoaded();
  let turned = 0;
  while (this.isRunning && turned <= UnlockRewindMaxPages) {
    if (this.collectionAtFirstPage()) {
      logDebug("unlock.rewound", { pages: turned });
      return true;
    }
    logDebug("unlock.rewinding", { pages: turned });
    for (let i = 0; i < UnlockRewindBurst && this.isRunning; i++) {
      this.tap(CollectionGrid.prevPage);
      this.sleep(UnlockRewindTapMs);
      turned++;
    }
    this.settleScreen(UnlockPageTurnSettleMs);
  }
  logWarn(
    "unlock.rewindFailed",
    "The collection would not go back to its first page",
    { pages: turned },
  );
  return false;
};
Tsum.prototype.readCappedCards = function () {
  const badges = CollectionGrid.lockBadges;
  const samples = CollectionGrid.lockSamples;
  const points = [];
  for (let i = 0; i < badges.length; i++) {
    for (let j = 0; j < samples.length; j++) {
      points.push({
        x: badges[i].x + samples[j].dx,
        y: badges[i].y + samples[j].dy,
      });
    }
  }
  const capped = [];
  const img = this.screenshot();
  try {
    const read = this.getColors(img, points);
    for (let i = 0; i < badges.length; i++) {
      let votes = 0;
      for (let j = 0; j < samples.length; j++) {
        if (
          isSameColor(
            CollectionGrid.lockColor,
            read[i * samples.length + j],
            CollectionGrid.lockDiff,
          )
        ) {
          votes++;
        }
      }
      capped.push(votes >= CollectionGrid.lockVotes);
    }
  } finally {
    releaseImage(img);
  }
  logDebug("unlock.cardsRead", { capped });
  return capped;
};
Tsum.prototype.leaveLevelCapToast = function () {
  const deadline = Date.now() + UnlockReturnWaitMs;
  let taps = 0;
  while (this.isRunning && Date.now() < deadline) {
    if (gPages.matches("TsumsPage")) {
      return true;
    }
    if (taps === 0 || gPages.matches("LevelCapRaised")) {
      this.tap(Page.LevelCapRaised.back);
      taps++;
    }
    this.settleScreen(UnlockToastSettleMs);
  }
  if (!this.isRunning) {
    return false;
  }
  logWarn(
    "unlock.toastStuck",
    "The level-cap toast would not go; asking the router to get back",
    { taps },
  );
  gPages.navigate("TsumsPage");
  return gPages.matches("TsumsPage");
};
Tsum.prototype.raiseCardLevelCap = function (slot) {
  this.tap(CollectionGrid.cells[slot]);
  this.settleScreen(UnlockSelectSettleMs);
  return this.raiseSelectedLevelCap({ slot });
};
Tsum.prototype.collectionOffersRaise = function () {
  const offsets = CollectionGrid.raiseCapSamples;
  const points = [];
  for (let i = 0; i < offsets.length; i++) {
    points.push({
      x: CollectionGrid.raiseCap.x + offsets[i].dx,
      y: CollectionGrid.raiseCap.y + offsets[i].dy,
    });
  }
  let offered = true;
  const img = this.screenshot();
  try {
    const read = this.getColors(img, points);
    for (let i = 0; i < read.length; i++) {
      offered =
        offered &&
        isSameColor(
          CollectionGrid.raiseCapColor,
          read[i],
          CollectionGrid.raiseCapDiff,
        );
    }
  } finally {
    releaseImage(img);
  }
  return offered;
};
Tsum.prototype.raiseSelectedLevelCap = function (fields) {
  if (!this.collectionOffersRaise()) {
    logWarn(
      "unlock.raiseNotOffered",
      "The tsum reads as capped but the panel offers no raise",
      fields,
    );
    return false;
  }
  logDebug("unlock.raising", fields);
  this.tap(CollectionGrid.raiseCap);
  if (!this.awaitPage("RaiseLevelCap", UnlockDialogWaitMs)) {
    logWarn(
      "unlock.dialogMissing",
      "The raise confirmation did not open",
      fields,
    );
    return false;
  }
  this.tap(Page.RaiseLevelCap.next);
  if (!this.awaitPage("LevelCapRaised", UnlockConfirmWaitMs)) {
    logWarn("unlock.raiseNotConfirmed", fields);
    this.tap(Page.RaiseLevelCap.back);
    return false;
  }
  if (!this.leaveLevelCapToast()) {
    logWarn("unlock.dialogMissing", "The collection did not come back", fields);
    return false;
  }
  logInfo("unlock.raised", fields);
  return true;
};
Tsum.prototype.taskAutoUnlockLevel = function () {
  if (roundInProgress()) {
    return false;
  }
  logInfo("page.tsums");
  gPages.navigate("TsumsPage");
  logInfo("unlock.start");
  const previous = this.sortCollection("levelLock");
  if (previous === null) {
    logInfo("unlock.end");
    return true;
  }
  const outcome = this.raiseCappedCards();
  this.restoreCollectionSort(previous, "levelLock");
  if (outcome !== null) {
    logInfo("unlock.end", outcome);
  }
  return true;
};
Tsum.prototype.raiseCappedCards = function () {
  this.rewindCollection();
  let raised = 0;
  let turnedPages = 0;
  let turnedEmpty = false;
  let recovered = false;
  let misses = 0;
  while (this.isRunning && raised < UnlockMaxRaises) {
    const capped = this.readCappedCards();
    let slot = -1;
    for (let i = 0; i < capped.length && slot < 0; i++) {
      if (capped[i]) {
        slot = i;
      }
    }
    if (slot >= 0) {
      turnedEmpty = false;
      recovered = false;
      if (!this.raiseCardLevelCap(slot)) {
        misses++;
        if (misses >= UnlockMaxMisses) {
          return {
            pages: turnedPages + 1,
            raised,
            misses,
            reason: "raise failed",
          };
        }
        logInfo("unlock.retrying", { slot, misses });
        if (!this.awaitPage("TsumsPage", UnlockReturnWaitMs)) {
          gPages.navigate("TsumsPage");
          if (turnedPages === 0) {
            this.rewindCollection();
          }
        }
        continue;
      }
      misses = 0;
      raised++;
      continue;
    }
    if (turnedPages === 0 && !recovered && !this.collectionAtFirstPage()) {
      recovered = true;
      this.rewindCollection();
      continue;
    }
    if (turnedEmpty) {
      return { pages: turnedPages + 1, raised, reason: "no more capped" };
    }
    if (turnedPages + 1 >= UnlockMaxPages) {
      logWarn(
        "unlock.pagesExhausted",
        "Reached the page limit with cards still capped",
        { pages: turnedPages + 1 },
      );
      return { pages: turnedPages + 1, raised, reason: "page limit" };
    }
    logInfo("unlock.nextPage", { page: turnedPages });
    this.tap(CollectionGrid.nextPage);
    this.settleScreen(UnlockPageTurnSettleMs);
    turnedPages++;
    turnedEmpty = true;
  }
  if (!this.isRunning) {
    return null;
  }
  logWarn(
    "unlock.raiseLimit",
    "Stopped at the safety limit rather than spending coins without end",
    { raised },
  );
  return { pages: turnedPages + 1, raised, reason: "raise limit" };
};
Tsum.prototype.readLevelUpMyTsumCap = function () {
  const t = LevelUpMyTsumCard;
  const column = [];
  for (let y = t.scanFromY; y < t.scanToY; y += t.scanStepY) {
    column.push({ x: t.gutterX, y });
  }
  let capped = null;
  const cards = [];
  let barY = 0;
  const lock = [];
  const img = this.screenshot();
  try {
    const read = this.getColors(img, column);
    let top = -1;
    let last = -1;
    for (let i = 0; i < read.length; i++) {
      if (!isSameColor(t.gutterColor, read[i], t.gutterDiff)) {
        continue;
      }
      const y = column[i].y;
      if (top < 0) {
        top = y;
      } else if (y - last > t.mergeGapY) {
        if (last - top >= t.minRunY) {
          cards.push({ top, bottom: last });
        }
        top = y;
      }
      last = y;
    }
    if (top >= 0 && last - top >= t.minRunY) {
      cards.push({ top, bottom: last });
    }
    if (cards.length > 0) {
      const card = cards[0];
      const height = card.bottom - card.top;
      if (cards.length === 1 && card.top >= t.singleMinTopY) {
        barY = card.top + t.singleBarFromTopY;
      } else if (height >= t.cardMinY && height <= t.cardMaxY) {
        barY = Math.floor((card.top + card.bottom) / 2);
      }
    }
    if (barY > 0) {
      const points = [];
      for (let i = 0; i < t.lockX.length; i++) {
        for (let j = 0; j < t.lockDy.length; j++) {
          points.push({ x: t.lockX[i], y: barY + t.lockDy[j] });
        }
      }
      const glyph = this.getColors(img, points);
      capped = true;
      for (let i = 0; i < glyph.length; i++) {
        capped = capped && isSameColor(t.lockColor, glyph[i], t.lockDiff);
        lock.push([glyph[i].r, glyph[i].g, glyph[i].b]);
      }
    }
  } finally {
    releaseImage(img);
  }
  logDebug("unlock.myTsum.read", {
    capped,
    cards: cards.length,
    card: cards.length > 0 ? cards[0] : null,
    barY,
    lock,
  });
  return capped;
};
Tsum.prototype.noteLevelUpMyTsumCap = function () {
  if (
    !this.autoUnlockMyTsumLevel ||
    this.myTsumCapSeen ||
    Date.now() < this.myTsumCapRetryAt
  ) {
    return;
  }
  if (this.readLevelUpMyTsumCap() === true) {
    this.myTsumCapSeen = true;
    logInfo("unlock.myTsum.capped", { myTsum: this.myTsum });
  }
};
Tsum.prototype.collectionShowsMyTsum = function () {
  const img = this.screenshot();
  try {
    const read = this.getColors(img, CollectionGrid.setButtonSamples);
    for (let i = 0; i < read.length; i++) {
      if (
        !isSameColor(
          CollectionGrid.setButtonGreyColor,
          read[i],
          CollectionGrid.setButtonGreyDiff,
        )
      ) {
        return false;
      }
    }
    return true;
  } finally {
    releaseImage(img);
  }
};
Tsum.prototype.raiseMyTsumLevelCap = function () {
  logInfo("unlock.myTsum.start", { myTsum: this.myTsum });
  gPages.navigate("TsumsPage");
  if (!this.awaitPage("TsumsPage", UnlockReturnWaitMs)) {
    return false;
  }
  if (!this.collectionShowsMyTsum()) {
    logWarn(
      "unlock.myTsum.notSelected",
      "The collection opened on another tsum; not raising",
      { myTsum: this.myTsum },
    );
    return false;
  }
  return this.raiseSelectedLevelCap({ myTsum: this.myTsum });
};
Tsum.prototype.raiseMyTsumLevelCapIfPending = function () {
  if (
    !this.autoUnlockMyTsumLevel ||
    !this.isRunning ||
    Date.now() < this.myTsumCapRetryAt
  ) {
    return;
  }
  if (!this.myTsumCapSeen) {
    const deadline = Date.now() + UnlockMyTsumLookMs;
    while (
      this.isRunning &&
      !this.myTsumCapSeen &&
      Date.now() < deadline &&
      gPages.detect(1, 0) === "TsumLevelUp"
    ) {
      this.sleep(UnlockMyTsumLookRestMs);
    }
  }
  if (!this.myTsumCapSeen) {
    return;
  }
  this.myTsumCapSeen = false;
  const raised = this.raiseMyTsumLevelCap();
  if (!raised && this.isRunning) {
    this.myTsumCapRetryAt = Date.now() + UnlockMyTsumRetryMs;
    logInfo("unlock.myTsum.backoff", {
      retryMinutes: UnlockMyTsumRetryMs / 6e4,
    });
  }
  logInfo("unlock.myTsum.end", { myTsum: this.myTsum, raised });
};
const BuyBoxDefaultMax = 10;
const BuyBoxMaxPurchases = 50;
const BuyBoxMaxMisses = 3;
const BuyBoxBannerMs = 4e3;
const BuyBoxDialogWaitMs = 6e3;
const BuyBoxRevealWaitMs = 90 * 1e3;
const BuyBoxReturnWaitMs = 10 * 1e3;
const BuyBoxLoadWaitMs = 8e3;
const BuyBoxLoadPollMs = 250;
const BuyBoxPeekMs = 500;
const BuyBoxRevealBurst = 4;
const BuyBoxRevealTapMs = 220;
const BuyBoxTabSettleMs = 2e3;
const BuyBoxDialogSettleMs = 2e3;
const BuyBoxRevealSettleMs = 2500;
const BuyBoxPanelSettleMs = 2500;
Tsum.prototype.readBoxTabs = function () {
  const img = this.screenshot();
  let panelEnds = 0;
  let gold = 0;
  let selected = -1;
  let tabs;
  let limited = null;
  try {
    const ends = this.getColors(img, BoxStore.rowEnds);
    for (let i = 0; i < ends.length; i++) {
      if (isSameColor(BoxStore.panelColor, ends[i], BoxStore.tabDiff)) {
        panelEnds++;
      }
    }
    const centres =
      panelEnds === BoxStore.rowEnds.length ? BoxStore.tabX3 : BoxStore.tabX4;
    tabs = centres.length;
    const points = [];
    for (let i = 0; i < centres.length; i++) {
      points.push({ x: centres[i], y: BoxStore.tabY });
    }
    const read = this.getColors(img, points);
    for (let i = 0; i < read.length; i++) {
      if (isSameColor(BoxStore.tabSelectedColor, read[i], BoxStore.tabDiff)) {
        gold++;
        selected = i;
      }
    }
    if (tabs === BoxStore.order4.length) {
      const icon = this.getColors(img, BoxStore.capsuleIcon);
      let red = 0;
      for (let i = 0; i < icon.length; i++) {
        if (
          isSameColor(
            BoxStore.capsuleIconColor,
            icon[i],
            BoxStore.capsuleIconDiff,
          )
        ) {
          red++;
        }
      }
      limited = red === icon.length ? "capsule" : "select";
    }
  } finally {
    releaseImage(img);
  }
  logDebug("box.tabRead", { tabs, panelEnds, selected, gold, limited });
  return gold === 1 ? { tabs, selected, limited } : null;
};
Tsum.prototype.awaitBoxTabs = function (timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const row = this.readBoxTabs();
    if (row !== null) {
      return row;
    }
    if (!this.isRunning || Date.now() >= deadline) {
      return null;
    }
    this.sleep(BuyBoxLoadPollMs);
  }
};
Tsum.prototype.openBoxTab = function (box) {
  const row = this.awaitBoxTabs(BuyBoxLoadWaitMs);
  if (row === null) {
    logWarn("box.storeLoading", "The store did not finish loading", { box });
    return null;
  }
  const tabs = row.tabs;
  const order = tabs === 3 ? BoxStore.order3 : BoxStore.order4.slice();
  if (row.limited !== null) {
    order[BoxStore.limitedSlot] = row.limited;
  }
  let index = -1;
  for (let i = 0; i < order.length; i++) {
    if (order[i] === box) {
      index = i;
    }
  }
  if (index < 0) {
    logInfo("box.notOffered", { box, tabs, limited: row.limited });
    return null;
  }
  if (row.selected === index) {
    return tabs;
  }
  const centres = tabs === 3 ? BoxStore.tabX3 : BoxStore.tabX4;
  for (
    let attempt = 0;
    attempt < BuyBoxMaxMisses && this.isRunning;
    attempt++
  ) {
    this.tap({ x: centres[index], y: BoxStore.tabTapY });
    this.settleScreen(BuyBoxTabSettleMs);
    const after = this.readBoxTabs();
    if (after !== null && after.selected === index) {
      logDebug("box.tabPicked", { box, tab: index, tabs });
      return tabs;
    }
  }
  logWarn("box.tabNotTaken", "The store would not select that box", {
    box,
    tab: index,
    tabs,
  });
  return null;
};
Tsum.prototype.readBoxButtonAt = function (img, x) {
  const points = [];
  for (let i = 0; i < BoxStore.probeDx.length; i++) {
    points.push({ x: x + BoxStore.probeDx[i], y: BoxStore.probeY });
  }
  const read = this.getColors(img, points);
  let available = 0;
  let soldOut = 0;
  for (let i = 0; i < read.length; i++) {
    if (isSameColor(BoxStore.availableColor, read[i], BoxStore.buttonDiff)) {
      available++;
    } else if (
      isSameColor(BoxStore.soldOutColor, read[i], BoxStore.buttonDiff)
    ) {
      soldOut++;
    }
  }
  if (available >= BoxStore.buttonVotes) {
    return "available";
  }
  return soldOut >= BoxStore.buttonVotes ? "soldOut" : "none";
};
Tsum.prototype.readBoxPurchase = function () {
  const img = this.screenshot();
  let pair, single;
  let one, ten;
  try {
    one = this.readBoxButtonAt(img, BoxStore.oneTimeX);
    ten = this.readBoxButtonAt(img, BoxStore.tenTimeX);
    single = this.readBoxButtonAt(img, BoxStore.onlyOneX);
  } finally {
    releaseImage(img);
  }
  pair = one !== "none" || ten !== "none";
  const offer = {
    oneTime: null,
    tenTime: null,
    soldOut: one === "soldOut" || ten === "soldOut" || single === "soldOut",
  };
  if (single === "available" && !pair) {
    offer.oneTime = { x: BoxStore.onlyOneX, y: BoxStore.tapY };
  } else {
    if (one === "available") {
      offer.oneTime = { x: BoxStore.oneTimeX, y: BoxStore.tapY };
    }
    if (ten === "available") {
      offer.tenTime = { x: BoxStore.tenTimeX, y: BoxStore.tapY };
    }
  }
  logDebug("box.buttonsRead", {
    oneTime: one,
    tenTime: ten,
    single,
    soldOut: offer.soldOut,
  });
  return offer;
};
Tsum.prototype.awaitBoxPurchase = function (timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const offer = this.readBoxPurchase();
    const drawn =
      offer.oneTime !== null || offer.tenTime !== null || offer.soldOut;
    if (drawn || !this.isRunning || Date.now() >= deadline) {
      return offer;
    }
    this.sleep(BuyBoxLoadPollMs);
  }
};
Tsum.prototype.clearBoxReveals = function (deadline) {
  let taps = 0;
  let closes = 0;
  while (this.isRunning && Date.now() < deadline) {
    const seen = gPages.peek(1, BuyBoxPeekMs);
    const name = seen === null ? "unknown" : seen.name;
    if (name === "NotEnoughCoins") {
      this.tap(Page.NotEnoughCoins.back);
      this.settleScreen(BuyBoxPanelSettleMs);
      return "noCoins";
    }
    if (name === "TsumTsumStorePage") {
      return "done";
    }
    if (
      name === "BoxPurchaseResult" ||
      name === "BoxPurchasedPage" ||
      name === "EventGift" ||
      name === "ClosePage"
    ) {
      this.tap(seen.back);
      this.settleScreen(BuyBoxPanelSettleMs);
      closes++;
      continue;
    }
    for (let i = 0; i < BuyBoxRevealBurst && this.isRunning; i++) {
      this.tap(BoxStore.revealAdvance);
      this.sleep(BuyBoxRevealTapMs);
      taps++;
    }
    this.settleScreen(BuyBoxRevealSettleMs);
  }
  if (!this.isRunning) {
    return "stuck";
  }
  const stuck = gPages.peek(1, BuyBoxPeekMs);
  logWarn("box.revealsStuck", "The boxes would not finish opening", {
    saw: stuck === null ? "nothing" : stuck.name,
    taps,
    closes,
  });
  gPages.navigate("TsumTsumStorePage");
  return "stuck";
};
Tsum.prototype.awaitBoxDialog = function (tenTimes, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (gPages.matches("ConfirmPurchasePage")) {
      this.settleScreen(BuyBoxDialogSettleMs);
      return "confirm";
    }
    if (tenTimes && gPages.matches("BoxTenTimeRefused")) {
      logInfo("box.tenRefused");
      this.leaveBoxTenTimeToast();
      return "refused";
    }
    if (!this.isRunning) {
      return "missed";
    }
    if (Date.now() >= deadline) {
      const seen = gPages.peek(1, BuyBoxPeekMs);
      logWarn("box.pageMissed", "Waited for a screen that did not come", {
        want: "ConfirmPurchasePage",
        saw: seen === null ? "nothing" : seen.name,
        waitedMs: timeoutMs,
      });
      return "missed";
    }
    this.sleep(BuyBoxLoadPollMs);
  }
};
Tsum.prototype.leaveBoxTenTimeToast = function () {
  const deadline = Date.now() + BuyBoxReturnWaitMs;
  let taps = 0;
  while (this.isRunning && Date.now() < deadline) {
    if (gPages.matches("TsumTsumStorePage")) {
      return true;
    }
    if (taps === 0 || gPages.matches("BoxTenTimeRefused")) {
      this.tap(Page.BoxTenTimeRefused.back);
      taps++;
    }
    this.settleScreen(BuyBoxPanelSettleMs);
  }
  logWarn("box.toastStuck", "The 10-Time refusal would not go", { taps });
  return false;
};
Tsum.prototype.buyOneBox = function (tenTimes, purchase, limit) {
  const offer = this.awaitBoxPurchase(BuyBoxLoadWaitMs);
  if (offer.oneTime === null && offer.tenTime === null) {
    if (offer.soldOut) {
      logInfo("box.soldOut");
      return "soldOut";
    }
    logWarn("box.notOffered", "The open box has no purchase button");
    return "unavailable";
  }
  const wanted =
    tenTimes && offer.tenTime !== null ? offer.tenTime : offer.oneTime;
  if (wanted === null) {
    logInfo("box.soldOut", { wanted: 1 });
    return "soldOut";
  }
  const size = wanted === offer.tenTime ? 10 : 1;
  logInfo("box.buying", { boxes: size });
  this.tap(wanted);
  const opened = this.awaitBoxDialog(size === 10, BuyBoxDialogWaitMs);
  if (opened === "refused") {
    return "tenRefused";
  }
  if (opened === "missed") {
    logWarn("box.dialogMissing", "The purchase confirmation did not open", {
      boxes: size,
    });
    return "missed";
  }
  const dialog = gPages.peek(1, BuyBoxPeekMs);
  this.tap(
    dialog !== null && dialog.name === "ConfirmPurchasePage"
      ? dialog.next
      : Page.ConfirmPurchaseBoxPage.next,
  );
  this.settleScreen(BuyBoxDialogSettleMs);
  const outcome = this.clearBoxReveals(Date.now() + BuyBoxRevealWaitMs);
  if (outcome === "noCoins") {
    logInfo("box.noCoins", { boxes: size });
    return "noCoins";
  }
  logInfo("box.bought", {
    purchase,
    limit,
    boxes: size,
    cleared: outcome === "done",
  });
  return outcome === "done" ? "bought" : "stuck";
};
Tsum.prototype.buyBoxes = function (box, size, maxPurchases) {
  const limit = Math.min(
    maxPurchases > 0 ? maxPurchases : BuyBoxDefaultMax,
    BuyBoxMaxPurchases,
  );
  let tenTimes = size === "ten" || size === "tenThenOne";
  let bought = 0;
  let misses = 0;
  while (this.mayContinue() && bought < limit) {
    this.banner("Box buying " + (bought + 1) + "/" + limit, BuyBoxBannerMs, 1);
    if (!gPages.matches("TsumTsumStorePage")) {
      if (
        !this.awaitPage(
          "TsumTsumStorePage",
          BuyBoxReturnWaitMs,
          "box.pageMissed",
        )
      ) {
        gPages.navigate("TsumTsumStorePage");
      }
    }
    const tabs = this.openBoxTab(box);
    if (tabs === null) {
      return { bought, reason: "box unavailable" };
    }
    const outcome = this.buyOneBox(tenTimes, bought + 1, limit);
    if (outcome === "bought") {
      misses = 0;
      bought++;
      continue;
    }
    if (outcome === "soldOut") {
      return { bought, reason: "sold out" };
    }
    if (outcome === "noCoins") {
      return { bought, reason: "not enough coins" };
    }
    if (outcome === "tenRefused") {
      if (size !== "tenThenOne") {
        return { bought, reason: "10-time refused" };
      }
      tenTimes = false;
      continue;
    }
    if (outcome === "stuck") {
      bought++;
    }
    misses++;
    if (misses >= BuyBoxMaxMisses) {
      return { bought, misses, reason: "purchase failed" };
    }
    logInfo("box.retrying", { misses });
  }
  if (!this.isRunning) {
    return null;
  }
  if (bought >= limit) {
    logInfo("box.purchaseLimit", { bought, limit });
    return { bought, reason: "purchase limit" };
  }
  return { bought, reason: "stood aside" };
};
Tsum.prototype.taskBuyBoxes = function () {
  if (roundInProgress()) {
    return false;
  }
  logInfo("box.start", {
    box: this.buyBoxType,
    size: this.buyBoxSize,
    limit: this.buyBoxMaxPurchases,
  });
  gPages.navigate("TsumTsumStorePage");
  const outcome = this.buyBoxes(
    this.buyBoxType,
    this.buyBoxSize,
    this.buyBoxMaxPurchases,
  );
  if (outcome !== null) {
    logInfo("box.end", outcome);
  }
  return true;
};
const TsumListMaxPages = 150;
const TsumListAttempts = 3;
const TsumListNumberReads = 3;
const TsumListPortraitPollMs = 60;
const TsumListPortraitWaitMs = 3e3;
const TsumListPortraitChanged = 0.9;
const TsumListPortraitStill = 0.98;
const TsumListColumns = [
  "order",
  "tsum",
  "name",
  "level",
  "level_cap",
  "skill",
  "skill_max",
  "skill_progress",
  "acquired",
  "build",
  "device",
];
var gTsumListLibrary = null;
function tsumListLibrary() {
  if (gTsumListLibrary === null) {
    gTsumListLibrary = myTsumLoadLibrary(TsumListPortrait.library, false);
  }
  return gTsumListLibrary;
}
Tsum.prototype.readCollectionCards = function () {
  const g = CollectionGrid;
  const points = [];
  for (let i = 0; i < g.cells.length; i++) {
    for (let j = 0; j < g.bodySamples.length; j++) {
      points.push({
        x: g.cells[i].x + g.bodySamples[j].dx,
        y: g.cells[i].y + g.bodySamples[j].dy,
      });
    }
  }
  const cards = [];
  const img = this.screenshot();
  try {
    const read = this.getColors(img, points);
    for (let i = 0; i < g.cells.length; i++) {
      let blue = 0;
      let gold = 0;
      for (let j = 0; j < g.bodySamples.length; j++) {
        const c = read[i * g.bodySamples.length + j];
        if (isSameColor(g.bodyColor, c, g.bodyDiff)) {
          blue++;
        } else if (isSameColor(g.selectedColor, c, g.selectedDiff)) {
          gold++;
        }
      }
      cards.push(
        gold >= g.bodyVotes
          ? "selected"
          : blue >= g.bodyVotes
            ? "card"
            : "empty",
      );
    }
  } finally {
    releaseImage(img);
  }
  return cards;
};
Tsum.prototype.readCardDate = function (slot) {
  const d = TsumListRegions.date;
  const cell = CollectionGrid.cells[slot];
  const seen = {};
  const reads = TsumListRegions.dateReads;
  for (let i = 0; i < reads.length; i++) {
    const r = reads[i];
    const got = this.readStatsNumbers({
      name: "tsum date",
      x: cell.x + d.dx,
      y: cell.y + d.dy,
      w: d.w,
      h: d.h,
      lo: [r.lo, r.lo, r.lo],
      hi: [255, 255, 255],
      slash: true,
      scale: r.scale,
    });
    if (
      got === null ||
      got.length !== 2 ||
      got[0] < 2014 ||
      got[0] > 2099 ||
      got[1] < 1 ||
      got[1] > 12
    ) {
      continue;
    }
    const date = got[0] + "-" + (got[1] < 10 ? "0" : "") + got[1];
    seen[date] = (seen[date] || 0) + 1;
    if (seen[date] === 2) {
      return date;
    }
  }
  return "";
};
function tsumListReadPair(ts, region) {
  let last = null;
  for (let i = 0; i < TsumListNumberReads; i++) {
    const got = ts.readStatsNumbers(region);
    if (got !== null && got.length === 2 && got[0] <= got[1]) {
      if (last !== null && last[0] === got[0] && last[1] === got[1]) {
        return got;
      }
      last = got;
    }
  }
  return null;
}
Tsum.prototype.readTsumDetail = function () {
  const r = TsumListRegions;
  const dx = this.collectionOffersRaise() ? r.levelCappedDx : 0;
  const level = Object.assign({}, r.level, { x: r.level.x + dx });
  return {
    level: tsumListReadPair(this, level),
    skill: tsumListReadPair(this, r.skill),
  };
};
Tsum.prototype.identifyCollectionTsum = function () {
  const build = this.gameBuild();
  const lib = tsumListLibrary();
  const sig =
    lib.length === 0 ? null : this.myTsumSignature(TsumListPortrait.icon);
  const match = sig === null ? null : myTsumMatch(sig, build, lib);
  const byPortrait =
    match === null
      ? null
      : {
          short: match.short,
          full: match.full,
          build: match.build,
          score: match.score,
          margin: match.margin,
          confident:
            match.score >= TsumListPortrait.minScore &&
            match.margin >= TsumListPortrait.minMargin,
        };
  if (byPortrait !== null && byPortrait.confident) {
    return byPortrait;
  }
  const byName = tsumListMatchName(this, build);
  logDebug("tsumList.identified", {
    portrait: byPortrait === null ? null : byPortrait.short,
    portraitScore: byPortrait === null ? null : +byPortrait.score.toFixed(3),
    portraitMargin: byPortrait === null ? null : +byPortrait.margin.toFixed(3),
    name: byName === null ? null : byName.short,
    nameScore: byName === null ? null : +byName.score.toFixed(3),
    nameMargin: byName === null ? null : +byName.margin.toFixed(3),
  });
  if (byName !== null && (byName.confident || byPortrait === null)) {
    return byName;
  }
  if (byPortrait !== null && byPortrait.score >= TsumListPortrait.aloneScore) {
    return Object.assign({}, byPortrait, { confident: true });
  }
  return byPortrait;
};
var gTsumListNames = null;
function tsumListNameLibrary() {
  if (gTsumListNames !== null) {
    return gTsumListNames;
  }
  const t = TsumListName;
  const lib = [];
  gTsumListNames = lib;
  if (typeof getScriptPath !== "function") {
    return lib;
  }
  const path = getScriptPath() + "/" + t.library;
  const lines = readFile(path).split("\n");
  let header = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, "");
    if (line === "" || line.charAt(0) === "#") {
      continue;
    }
    if (!header) {
      header = true;
      const want = t.magic + " " + t.format + " w=" + t.w + " h=" + t.h;
      if (line.substring(0, want.length) !== want) {
        logWarn("tsums.staleTemplate", { file: path, header: line });
        return lib;
      }
      continue;
    }
    const parts = line.split("\t");
    const sig = parts.length >= 3 ? myTsumUnpack(parts[2], t.w * t.h) : null;
    if (sig !== null) {
      lib.push({
        short: parts[0],
        build: parts[1],
        vec: tsumListNamePrepare(sig),
      });
    }
  }
  if (lib.length === 0) {
    logWarn("tsums.noLibrary", { reason: "no usable rows", file: path });
  }
  return lib;
}
function tsumListMatchName(ts, build) {
  const lib = tsumListNameLibrary();
  if (lib.length === 0) {
    return null;
  }
  const read = tsumListNameSignature(ts);
  if (read === null) {
    return null;
  }
  const vec = tsumListNamePrepare(read.sig);
  let best = -2;
  let second = -2;
  let winner = "";
  for (let i = 0; i < lib.length; i++) {
    if (lib[i].build !== build) {
      continue;
    }
    let dot = 0;
    for (let j = 0; j < vec.length; j++) {
      dot += vec[j] * lib[i].vec[j];
    }
    if (dot > best) {
      second = best;
      best = dot;
      winner = lib[i].short;
    } else if (dot > second) {
      second = dot;
    }
  }
  if (winner === "") {
    return null;
  }
  const margin = second < -1 ? best : best - second;
  return {
    short: winner,
    full: tsumListDisplayName(winner, build),
    build,
    score: best,
    margin,
    confident:
      best >= TsumListName.minScore && margin >= TsumListName.minMargin,
  };
}
function tsumListDisplayName(short, build) {
  const lib = myTsumLibrary();
  for (let i = 0; i < lib.length; i++) {
    if (lib[i].short === short) {
      return lib[i].names[build];
    }
  }
  return short;
}
function tsumListNameSignature(ts) {
  const t = TsumListName;
  const origin = ts.toRealXY(t.band.x, t.band.y);
  const w = Math.floor(t.band.w * ts.captureGameRatio);
  const h = Math.floor(t.band.h * ts.captureGameRatio);
  const img = getScreenshotModify(origin.x, origin.y, w, h, 0, 0, 100);
  if (!statsImageOk(img)) {
    return null;
  }
  let mask = null;
  let cur = null;
  try {
    mask = inRange(img, t.lo, t.lo, t.lo, 0, 255, 255, 255, 255);
    if (!statsImageOk(mask)) {
      mask = null;
      return null;
    }
    const boxes = findContours(mask, 2, 0);
    let tallest = null;
    for (let i = 0; i < boxes.length; i++) {
      if (tallest === null || boxes[i].height > tallest.height) {
        tallest = boxes[i];
      }
    }
    if (tallest === null) {
      return null;
    }
    let x0 = tallest.x,
      y0 = tallest.y;
    let x1 = tallest.x + tallest.width,
      y1 = tallest.y + tallest.height;
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const overlap =
        Math.min(b.y + b.height, tallest.y + tallest.height) -
        Math.max(b.y, tallest.y);
      if (overlap < Math.min(b.height, tallest.height) * t.rowOverlap) {
        continue;
      }
      x0 = Math.min(x0, b.x);
      y0 = Math.min(y0, b.y);
      x1 = Math.max(x1, b.x + b.width);
      y1 = Math.max(y1, b.y + b.height);
    }
    cur = cropImage(mask, x0, y0, x1 - x0, y1 - y0);
    for (;;) {
      const size = getImageSize(cur);
      if (size.width <= t.w * 2 && size.height <= t.h * 2) {
        break;
      }
      const nw = Math.max(t.w, Math.ceil(size.width / 2));
      const nh = Math.max(t.h, Math.ceil(size.height / 2));
      if (nw === size.width && nh === size.height) {
        break;
      }
      const half = resizeImage(cur, nw, nh);
      releaseImage(cur);
      cur = half;
    }
    const small = resizeImage(cur, t.w, t.h);
    releaseImage(cur);
    cur = small;
    const points = [];
    for (let y = 0; y < t.h; y++) {
      for (let x = 0; x < t.w; x++) {
        points.push({ x, y });
      }
    }
    const read = getImageColors(cur, points);
    const sig = [];
    for (let i = 0; i < read.length; i++) {
      sig.push(read[i].r);
    }
    return { sig, aspect: (x1 - x0) / (y1 - y0) };
  } finally {
    if (cur !== null) {
      releaseImage(cur);
    }
    if (mask !== null) {
      releaseImage(mask);
    }
    releaseImage(img);
  }
}
function tsumListNamePrepare(sig) {
  let mean = 0;
  for (let i = 0; i < sig.length; i++) {
    mean += sig[i];
  }
  mean /= sig.length;
  let sum = 0;
  const v = [];
  for (let i = 0; i < sig.length; i++) {
    v.push(sig[i] - mean);
    sum += (sig[i] - mean) * (sig[i] - mean);
  }
  const norm = Math.sqrt(sum);
  for (let i = 0; i < v.length && norm > 0; i++) {
    v[i] /= norm;
  }
  return v;
}
Tsum.prototype.saveCollectionPortrait = function (path) {
  const rect = TsumListPortrait.icon;
  const from = this.toRealXY(rect.from.x, rect.from.y);
  const to = this.toRealXY(rect.to.x, rect.to.y);
  const img = getScreenshotModify(
    from.x,
    from.y,
    to.x - from.x,
    to.y - from.y,
    0,
    0,
    100,
  );
  if (!statsImageOk(img)) {
    return;
  }
  try {
    saveImage(img, path);
    logDebug("tsumList.portraitSaved", { path });
  } finally {
    releaseImage(img);
  }
};
Tsum.prototype.readCollectionCard = function (slot, order, date, shotDir) {
  let selected = false;
  for (let i = 0; i < TsumListAttempts && !selected && this.isRunning; i++) {
    const before = this.myTsumSignature(TsumListPortrait.icon);
    this.tap(CollectionGrid.cells[slot]);
    this.awaitCollectionPortrait(before);
    selected = this.readCollectionCards()[slot] === "selected";
  }
  const row = {
    order,
    tsum: "",
    name: "",
    level: null,
    levelCap: null,
    skill: null,
    skillMax: null,
    skillProgress: null,
    acquired: date,
  };
  if (!selected) {
    logWarn(
      "tsumList.cardMissed",
      "A card would not select; its row has only the date",
      { order, slot },
    );
    return row;
  }
  const detail = this.readTsumDetail();
  if (detail.level !== null) {
    row.level = detail.level[0];
    row.levelCap = detail.level[1];
  }
  if (detail.skill !== null) {
    row.skill = detail.skill[0];
    row.skillMax = detail.skill[1];
    if (row.skill < row.skillMax) {
      row.skillProgress = this.readSkillProgress();
    }
  }
  const id = this.identifyCollectionTsum();
  if (id !== null && id.confident) {
    row.tsum = id.short;
    row.name = id.full;
  } else {
    const path = shotDir + "/unnamed_" + order + ".png";
    this.saveCollectionPortrait(path);
    logInfo("tsumList.unnamed", {
      order,
      best: id === null ? null : id.short,
      score: id === null ? null : +id.score.toFixed(3),
      margin: id === null ? null : +id.margin.toFixed(3),
      path,
    });
  }
  logDebug("tsumList.cardRead", row);
  return row;
};
Tsum.prototype.awaitCollectionPortrait = function (before) {
  const startedAt = Date.now();
  let changed = before === null;
  let prev = null;
  const beforeVec = before === null ? null : myTsumPrepare(before);
  while (this.isRunning && Date.now() - startedAt < TsumListPortraitWaitMs) {
    this.sleep(TsumListPortraitPollMs);
    const sig = this.myTsumSignature(TsumListPortrait.icon);
    if (sig === null) {
      continue;
    }
    const vec = myTsumPrepare(sig);
    if (!changed) {
      changed =
        beforeVec !== null &&
        myTsumSimilarity(beforeVec, vec) < TsumListPortraitChanged;
      prev = vec;
      continue;
    }
    if (prev !== null && myTsumSimilarity(prev, vec) >= TsumListPortraitStill) {
      logDebug("tsumList.portraitSettled", { ms: Date.now() - startedAt });
      return true;
    }
    prev = vec;
  }
  logDebug("tsumList.portraitSettled", {
    ms: Date.now() - startedAt,
    changed,
    timedOut: true,
  });
  return false;
};
Tsum.prototype.readSkillProgress = function () {
  const b = TsumListRegions.skillBar;
  const f = TsumListRegions.skillFill;
  const points = [];
  for (let y = b.fromY; y <= b.toY; y += b.stepY) {
    for (let x = b.fromX; x <= b.toX; x += b.stepX) {
      points.push({ x, y });
    }
  }
  let end = -1;
  const img = this.screenshot();
  try {
    const read = this.getColors(img, points);
    for (let i = 0; i < read.length; i++) {
      const c = read[i];
      if (
        c.r >= f.rMin &&
        c.g >= f.gMin &&
        c.b <= f.bMax &&
        points[i].x > end
      ) {
        end = points[i].x;
      }
    }
  } finally {
    releaseImage(img);
  }
  if (end < 0) {
    return 0;
  }
  const pct = Math.round(((end - b.zeroX) / (b.fullX - b.zeroX)) * 100);
  return Math.max(0, Math.min(100, pct));
};
function tsumListCsv(rows, build, device) {
  const cell = function (v) {
    return v === null ? "" : String(v);
  };
  const lines = [TsumListColumns.join(",")];
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    lines.push(
      [
        String(r.order),
        statsCsvField(r.tsum),
        statsCsvField(r.name),
        cell(r.level),
        cell(r.levelCap),
        cell(r.skill),
        cell(r.skillMax),
        cell(r.skillProgress),
        r.acquired,
        build,
        statsCsvField(device),
      ].join(","),
    );
  }
  return lines.join("\n") + "\n";
}
Tsum.prototype.taskExportTsumList = function () {
  if (roundInProgress()) {
    return false;
  }
  const stamp = statsFileStamp(new Date());
  const base =
    this.storagePath + "/" + Config.recordDir + "/tsum_list_" + stamp;
  const csvPath = base + ".csv";
  const build = this.gameBuild();
  const device = typeof getDeviceName === "function" ? getDeviceName() : "";
  logInfo("tsumList.start", { file: csvPath });
  this.banner("Exporting the Tsum list", 4e3);
  gPages.navigate("TsumsPage");
  if (!this.awaitPage("TsumsPage", UnlockReturnWaitMs, "tsumList.pageMissed")) {
    logInfo("tsumList.end", { tsums: 0, reason: "no collection" });
    return true;
  }
  const previous = this.sortCollection("dateAcquired", true);
  if (previous === null) {
    logInfo("tsumList.end", { tsums: 0, reason: "sort failed" });
    return true;
  }
  this.rewindCollection();
  const rows = [];
  let unnamed = 0;
  let reason = "page limit";
  let pages = 0;
  for (let page = 0; page < TsumListMaxPages && this.isRunning; page++) {
    pages = page + 1;
    this.awaitCollectionLoaded();
    const cards = this.readCollectionCards();
    const dates = [];
    for (let slot = 0; slot < cards.length; slot++) {
      dates.push(cards[slot] === "empty" ? "" : this.readCardDate(slot));
    }
    let ended = false;
    for (let slot = 0; slot < cards.length && this.isRunning; slot++) {
      if (cards[slot] === "empty") {
        ended = true;
        break;
      }
      const row = this.readCollectionCard(
        slot,
        rows.length + 1,
        dates[slot],
        base,
      );
      if (row.tsum === "") {
        unnamed++;
      }
      rows.push(row);
    }
    try {
      writeFile(csvPath, tsumListCsv(rows, build, device));
    } catch (e) {
      logWarn("tsumList.writeFailed", "Could not write the Tsum list", {
        file: csvPath,
        errorText: String(e),
      });
    }
    logInfo("tsumList.pageRead", { page: pages, tsums: rows.length });
    if (ended || this.collectionAtLastPage()) {
      reason = "end of list";
      break;
    }
    const before = this.myTsumSignature(tsumListCellRect(0));
    let turned = false;
    for (let i = 0; i < TsumListAttempts && !turned && this.isRunning; i++) {
      this.tap(CollectionGrid.nextPage);
      this.settleScreen(UnlockPageTurnSettleMs);
      const after = this.myTsumSignature(tsumListCellRect(0));
      turned =
        before === null ||
        after === null ||
        myTsumSimilarity(myTsumPrepare(before), myTsumPrepare(after)) < 0.98;
    }
    if (!turned) {
      logWarn(
        "tsumList.pageTurnMissed",
        "The collection would not turn the page",
        { page: pages },
      );
      reason = "page turn failed";
      break;
    }
  }
  if (!this.isRunning) {
    reason = "stopped";
  }
  this.restoreCollectionSort(previous, "dateAcquired");
  logInfo("tsumList.end", {
    tsums: rows.length,
    unnamed,
    pages,
    reason,
    file: csvPath,
  });
  this.banner("Tsum list: " + rows.length + " saved", 6e3);
  return true;
};
function tsumListCellRect(slot) {
  const c = CollectionGrid.cells[slot];
  return {
    from: { x: c.x - 60, y: c.y - 70 },
    to: { x: c.x + 60, y: c.y + 50 },
  };
}
const FeverConfirmSamples = 2;
const FeverSampleGapMs = 300;
const FeverUnknownHoldMs = 2e3;
class FeverWatcher {
  active;
  since;
  seenAt;
  subscriptions;
  pending;
  pendingCount;
  capturedAt;
  readableAt;
  nextIndex;
  notifying;
  constructor() {
    this.active = false;
    this.since = 0;
    this.seenAt = 0;
    this.subscriptions = [];
    this.pending = false;
    this.pendingCount = 0;
    this.capturedAt = 0;
    this.readableAt = 0;
    this.nextIndex = 0;
    this.notifying = false;
  }
  subscribe(sub) {
    const entry = {
      id: sub.id,
      what: sub.what,
      handler: sub.handler,
      index: this.nextIndex++,
    };
    for (let i = 0; i < this.subscriptions.length; i++) {
      if (this.subscriptions[i].id === entry.id) {
        entry.index = this.subscriptions[i].index;
        this.subscriptions[i] = entry;
        return entry;
      }
    }
    this.subscriptions.push(entry);
    return entry;
  }
  unsubscribe(id) {
    for (let i = 0; i < this.subscriptions.length; i++) {
      if (this.subscriptions[i].id === id) {
        this.subscriptions.splice(i, 1);
        return true;
      }
    }
    return false;
  }
  elapsedMs() {
    return this.since === 0 ? 0 : Date.now() - this.since;
  }
  update(tsum, page) {
    if (
      page === "unknown" &&
      Date.now() - this.readableAt < FeverUnknownHoldMs
    ) {
      return this.active;
    }
    if (page !== "GamePlaying") {
      return this.observe(tsum, false, page);
    }
    const now = Date.now();
    if (now - this.capturedAt < FeverSampleGapMs) {
      return this.active;
    }
    this.capturedAt = now;
    return this.observe(tsum, tsum.isFeverTime(), page);
  }
  observe(tsum, active, page) {
    const now = Date.now();
    this.seenAt = now;
    if (page !== "unknown") {
      this.readableAt = now;
    }
    if (active === this.active) {
      this.pendingCount = 0;
      if (this.since === 0) {
        this.since = now;
      }
      return this.active;
    }
    if (this.pending !== active) {
      this.pending = active;
      this.pendingCount = 0;
    }
    this.pendingCount++;
    if (this.pendingCount < FeverConfirmSamples) {
      return this.active;
    }
    const lasted = this.since === 0 ? 0 : now - this.since;
    this.active = active;
    this.since = now;
    this.pendingCount = 0;
    this.broadcast(tsum, { active, at: now, lastedMs: lasted, page, ts: tsum });
    return this.active;
  }
  reset() {
    this.active = false;
    this.since = 0;
    this.seenAt = 0;
    this.pendingCount = 0;
    this.capturedAt = 0;
    this.readableAt = 0;
  }
  broadcast(tsum, event) {
    if (this.notifying) {
      return;
    }
    this.notifying = true;
    try {
      for (let i = 0; i < this.subscriptions.length; i++) {
        const sub = this.subscriptions[i];
        if (!tsum.isRunning) {
          break;
        }
        try {
          sub.handler.call(tsum, event);
        } catch (e) {
          logError("fever.subscriptionThrew", "Fever subscription threw", {
            subscription: sub.id,
            errorText: "" + e,
          });
        }
      }
    } finally {
      this.notifying = false;
    }
  }
}
var gFever = new FeverWatcher();
Tsum.prototype.isFeverTime = function (img) {
  const own = img === undefined;
  const frame = own ? this.screenshot() : img;
  try {
    const samples = this.getColors(frame, FeverProbes);
    for (let i = 0; i < FeverProbes.length; i++) {
      const probe = FeverProbes[i];
      if (absColor(probe, samples[i]) < probe.threshold !== probe.match) {
        return false;
      }
    }
    return true;
  } finally {
    if (own) {
      releaseImage(frame);
    }
  }
};
Tsum.prototype.feverRemainingMs = function () {
  const bar = FeverBar;
  const topLeft = this.toRealXY(bar.xStart, bar.y - bar.band);
  const bottomRight = this.toRealXY(bar.xEnd, bar.y + bar.band);
  const x = Math.max(0, topLeft.x);
  const y = Math.max(0, topLeft.y);
  const w = Math.max(1, bottomRight.x - x);
  const h = Math.max(1, bottomRight.y - y);
  const img = getScreenshotModify(x, y, w, h, 0, 0, 100);
  try {
    const pts = [];
    const step = (bar.xEnd - bar.xStart) / bar.samples;
    for (let i = 0; i < bar.samples; i++) {
      const p = this.toRealXY(bar.xStart + (i + 0.5) * step, bar.y);
      pts.push({ x: p.x - x, y: p.y - y });
    }
    const colors = getImageColors(img, pts);
    let lit = 0;
    while (lit < colors.length) {
      const c = colors[lit];
      if (Math.max(c.r, c.g, c.b) < bar.litValue) {
        break;
      }
      lit++;
    }
    return Math.round((lit * bar.durationMs) / bar.samples);
  } finally {
    releaseImage(img);
  }
};
var LorcanaConfig = {
  ringCenterX: 160,
  ringCenterY: 1635,
  ringRimRadii: [118, 121, 124],
  ringSamples: 36,
  ringGoldHueMin: 16,
  ringGoldHueMax: 70,
  ringGoldSatMin: 0.24,
  ringGoldValMin: 140,
  ringPresentMin: 0.36,
  ringAbsentMax: 0.25,
  ringAbsentReads: 3,
  ringPresentReads: 2,
  cardTapX: 540,
  cardTapY: 1700,
  cardTapDuring: 20,
  cardPollMs: 250,
  cardQuietAfterSkillMs: 4e3,
  bubbleMinDist: 28,
  bubbleParam1: 20,
  bubbleParam2: 20,
  bubbleMinRadius: 15,
  bubbleMaxRadius: 26,
  stoneMinCool: 40,
  stoneMargin: 60,
  stoneSampleFraction: 3,
  stoneTapDuring: 10,
};
var gLorcana = {
  transformed: false,
  absentReads: 0,
  presentReads: 0,
  lastLookAt: 0,
  quietUntil: 0,
};
function lorcanaReset() {
  gLorcana.transformed = false;
  gLorcana.absentReads = 0;
  gLorcana.presentReads = 0;
  gLorcana.lastLookAt = 0;
  gLorcana.quietUntil = 0;
}
function lorcanaNoteSkillFired() {
  gLorcana.quietUntil = Date.now() + LorcanaConfig.cardQuietAfterSkillMs;
}
function lorcanaEndSkillQuiet() {
  gLorcana.quietUntil = 0;
}
function lorcanaExtraClusterSlots(ts) {
  return ts.lorcanaCard && !gLorcana.transformed ? 1 : 0;
}
function lorcanaIsGold(c) {
  const cfg = LorcanaConfig;
  const max = Math.max(c.r, c.g, c.b);
  const min = Math.min(c.r, c.g, c.b);
  if (
    max < cfg.ringGoldValMin ||
    max === 0 ||
    (max - min) / max < cfg.ringGoldSatMin
  ) {
    return false;
  }
  let hue;
  if (max === c.r) {
    hue = (60 * (c.g - c.b)) / (max - min);
  } else if (max === c.g) {
    hue = 120 + (60 * (c.b - c.r)) / (max - min);
  } else {
    hue = 240 + (60 * (c.r - c.g)) / (max - min);
  }
  if (hue < 0) {
    hue += 360;
  }
  return hue >= cfg.ringGoldHueMin && hue <= cfg.ringGoldHueMax;
}
Tsum.prototype.lorcanaReadMedallion = function () {
  const cfg = LorcanaConfig;
  const centre = this.toRealXY(cfg.ringCenterX, cfg.ringCenterY);
  const ratio = this.captureGameRatio;
  const radii = cfg.ringRimRadii;
  const reach = Math.ceil((radii[radii.length - 1] + 2) * ratio);
  const x = centre.x - reach;
  const y = centre.y - reach;
  const size = reach * 2 + 1;
  if (
    x < 0 ||
    y < 0 ||
    x + size > this.screenWidth ||
    y + size > this.screenHeight
  ) {
    return null;
  }
  const pts = [];
  for (let i = 0; i < cfg.ringSamples; i++) {
    const a = (2 * Math.PI * i) / cfg.ringSamples;
    for (let j = 0; j < radii.length; j++) {
      pts.push({
        x: Math.round(reach + radii[j] * ratio * Math.cos(a)),
        y: Math.round(reach + radii[j] * ratio * Math.sin(a)),
      });
    }
  }
  const img = getScreenshotModify(x, y, size, size, 0, 0, 100);
  try {
    const cols = getImageColors(img, pts);
    let hit = 0;
    for (let i = 0; i < cfg.ringSamples; i++) {
      for (let j = 0; j < radii.length; j++) {
        if (lorcanaIsGold(cols[i * radii.length + j])) {
          hit++;
          break;
        }
      }
    }
    return hit / cfg.ringSamples;
  } finally {
    releaseImage(img);
  }
};
Tsum.prototype.lorcanaMaybeTapCard = function () {
  if (!this.lorcanaCard || !this.isRunning) {
    return false;
  }
  const cfg = LorcanaConfig;
  const now = Date.now();
  if (now < gLorcana.quietUntil) {
    return false;
  }
  if (now - gLorcana.lastLookAt < cfg.cardPollMs) {
    return false;
  }
  gLorcana.lastLookAt = now;
  const rim = this.lorcanaReadMedallion();
  if (rim == null) {
    return false;
  }
  if (rim >= cfg.ringPresentMin) {
    gLorcana.presentReads++;
    gLorcana.absentReads = 0;
  } else if (rim <= cfg.ringAbsentMax) {
    gLorcana.absentReads++;
    gLorcana.presentReads = 0;
  }
  if (!gLorcana.transformed && gLorcana.absentReads >= cfg.ringAbsentReads) {
    gLorcana.transformed = true;
    logInfo("lorcana.transformed", { skill: this.skillType, rim });
    this.banner("Lorcana: transformed", 3e3);
    return true;
  }
  if (gLorcana.transformed) {
    if (gLorcana.presentReads >= cfg.ringPresentReads) {
      gLorcana.transformed = false;
      logWarn("lorcana.untransformed", { rim });
    }
    return false;
  }
  if (gLorcana.presentReads > 0) {
    this.tap({ x: cfg.cardTapX, y: cfg.cardTapY }, cfg.cardTapDuring);
  }
  return false;
};
function lorcanaFindBubbles(ts) {
  const cfg = LorcanaConfig;
  const img = ts.playScreenshotSquare();
  let grayImg = null;
  try {
    grayImg = buildBoardGray(img);
    const found = houghCircles(
      grayImg,
      3,
      1,
      cfg.bubbleMinDist,
      cfg.bubbleParam1,
      cfg.bubbleParam2,
      cfg.bubbleMinRadius,
      cfg.bubbleMaxRadius,
    );
    const out = [];
    if (found.length === 0) {
      return out;
    }
    const last = ts.playResizeWidth - 1;
    const clamp = (v) => Math.max(0, Math.min(last, Math.round(v)));
    const pts = [];
    for (const k in found) {
      const b = found[k];
      const d = Math.max(1, Math.round(b.radius / cfg.stoneSampleFraction));
      const cx = clamp(b.x),
        cy = clamp(b.y);
      pts.push({ x: cx, y: cy });
      pts.push({ x: clamp(b.x - d), y: cy });
      pts.push({ x: clamp(b.x + d), y: cy });
      pts.push({ x: cx, y: clamp(b.y - d) });
      pts.push({ x: cx, y: clamp(b.y + d) });
    }
    const cols = getImageColors(img, pts);
    for (let i = 0; i < found.length; i++) {
      let r = 0,
        g = 0,
        b = 0;
      for (let j = 0; j < 5; j++) {
        const c = cols[i * 5 + j];
        r += c.r;
        g += c.g;
        b += c.b;
      }
      r /= 5;
      g /= 5;
      b /= 5;
      out.push({
        x: found[i].x,
        y: found[i].y,
        r: found[i].radius,
        color: { r, g, b, a: 0 },
        cool: b - r,
      });
    }
    return out;
  } finally {
    if (grayImg != null) {
      releaseImage(grayImg);
    }
    releaseImage(img);
  }
}
Tsum.prototype.popLorcanaStoneBubble = function () {
  if (!this.isRunning) {
    return 0;
  }
  const cfg = LorcanaConfig;
  const bubbles = lorcanaFindBubbles(this);
  if (bubbles.length === 0) {
    return 0;
  }
  let best = -1,
    bestCool = -Infinity,
    runnerUp = -Infinity;
  for (let i = 0; i < bubbles.length; i++) {
    const cool = bubbles[i].cool;
    if (cool > bestCool) {
      runnerUp = bestCool;
      bestCool = cool;
      best = i;
    } else if (cool > runnerUp) {
      runnerUp = cool;
    }
  }
  const clear =
    best >= 0 &&
    bestCool >= cfg.stoneMinCool &&
    (bubbles.length === 1 || bestCool - runnerUp >= cfg.stoneMargin);
  const targets = clear ? [bubbles[best]] : bubbles;
  for (let i = 0; i < targets.length; i++) {
    const b = targets[i];
    const x = Math.floor(
      this.playOffsetX + (b.x * this.playWidth) / this.playResizeWidth,
    );
    const y = Math.floor(
      this.playOffsetY + (b.y * this.playHeight) / this.playResizeHeight,
    );
    tap(x, y, cfg.stoneTapDuring);
  }
  logDebug("lorcana.stonePopped", {
    aimed: clear,
    seen: bubbles.length,
    popped: targets.length,
    cool: Math.round(bestCool),
    runnerUp: Math.round(runnerUp),
  });
  this.gameBubbles = [];
  return targets.length;
};
var ChainCounterConfig = {
  scanWidth: 540,
  styles: [
    { lo: { b: 80, g: 20, r: 0 }, hi: { b: 180, g: 130, r: 110 } },
    { lo: { b: 30, g: 0, r: 100 }, hi: { b: 140, g: 90, r: 230 } },
    { lo: { b: 120, g: 90, r: 70 }, hi: { b: 205, g: 190, r: 175 } },
    { lo: { b: 0, g: 0, r: 0 }, hi: { b: 159, g: 159, r: 159 } },
  ],
  plateFloor: 170,
  boxHeight: { min: 20, max: 36 },
  boxWidth: { min: 4, max: 34 },
  mergedAspect: 2.4,
  minArea: 40,
  plateRing: 3,
  plateFrac: 0.35,
  plateProbeFrac: 0.25,
  hudBand: 1.25,
  minScore: 0.85,
  minMargin: 0.02,
  aspectSlack: 0.15,
  digitGap: 0.7,
  nearTail: 12,
  nearMargin: { up: 2.5, side: 1.5 },
  settleMs: 60,
};
var ChainDigits = {
  0: [
    ".......######.......",
    ".....##########.....",
    "....###......###....",
    "...###........###...",
    "..###..........###..",
    "..##....####....##..",
    ".##.....####.....##.",
    ".##....###.##....##.",
    ".##....##..##....##.",
    ".#.....##..##.....##",
    "##.....##..##.....##",
    "##.....##...#.....##",
    "##.....##...#.....##",
    "##.....##...#.....##",
    "##.....##...#.....##",
    "##.....##...#.....##",
    "##.....##...#.....##",
    "##.....##..##.....##",
    ".#.....##..##.....#.",
    ".##....##..##....##.",
    ".##....##..##....##.",
    ".##.....####.....##.",
    "..##.....###....##..",
    "...##..........###..",
    "...###........###...",
    "....####....####....",
    ".....##########.....",
    ".......######.......",
  ],
  1: [
    "..........######....",
    "........##########..",
    "......#####.....####",
    "....#####........###",
    ".#####...........###",
    "####.............###",
    "###..............###",
    "###.....##.......###",
    ".#########.......###",
    "...#######.......###",
    ".......###.......###",
    ".......###.......###",
    ".......###.......###",
    ".......###.......###",
    ".......###.......###",
    ".......###.......###",
    ".......###.......###",
    ".......###.......###",
    ".......###.......###",
    ".......###.......###",
    ".......###.......###",
    ".......###.......###",
    ".......###.......###",
    ".......###.......###",
    ".......###.......###",
    "........###.....####",
    ".........#########..",
    "...........#####....",
  ],
  2: [
    ".......#######......",
    "....#############...",
    "...###........####..",
    "..###...........##..",
    "..##.............##.",
    ".##......##......##.",
    ".##....######.....##",
    ".##....###.##.....##",
    ".##....##...#.....##",
    ".##...##...##.....##",
    ".###.###...##.....##",
    "..#####...###.....##",
    "...###..###......##.",
    ".......###.......##.",
    "......###.......##..",
    "....###........###..",
    "....##........###...",
    "...##.......####....",
    "..##.......####.....",
    ".###......###.......",
    ".##.....#####.......",
    ".##....############.",
    "##......############",
    "##................##",
    "##................##",
    "##................##",
    ".##################.",
    "..################..",
  ],
  3: [
    ".......#######......",
    "....############....",
    "...####.......###...",
    "..###...........##..",
    "..##.............##.",
    ".##.....####.....##.",
    ".##....######....##.",
    ".##....##.###.....#.",
    ".##...##...##.....#.",
    "..######...##....##.",
    "...#########.....##.",
    ".....######.....##..",
    ".....##........###..",
    ".....##........###..",
    ".....###.........##.",
    "......#######....##.",
    "..###...#####.....##",
    ".######....##.....##",
    ".##..##.....#.....##",
    "##....##...##.....##",
    "##....###..##.....##",
    "##.....#####......##",
    ".##.....###......##.",
    ".##..............##.",
    "..###..........###..",
    "...###.......####...",
    "....############....",
    "......#######.......",
  ],
  4: [
    "...........###......",
    ".........#######....",
    ".........##...##....",
    "........##.....##...",
    ".......##......##...",
    ".......##......##...",
    "......##.......##...",
    "......##.......##...",
    ".....##........##...",
    ".....#.........##...",
    "....##...##....##...",
    "...##....##....##...",
    "...##...###....##...",
    "..##....###....##...",
    "..##...####....##...",
    ".##...#####....##...",
    ".##...#####....###..",
    "##...#####.....####.",
    "##................##",
    "##................##",
    "##................##",
    "###..............###",
    ".##########....####.",
    "..#########....###..",
    ".........##....##...",
    ".........##...##....",
    "..........######....",
    "...........####.....",
  ],
  5: [
    "....##############..",
    "..#################.",
    "..##.............##.",
    ".##..............##.",
    ".##..............##.",
    ".##.............###.",
    ".##.....##########..",
    ".##....#########....",
    ".##....#########....",
    ".##...........###...",
    ".##............###..",
    ".#..............###.",
    ".#.......#.......##.",
    ".#.....#####.....##.",
    ".##....######.....##",
    ".##...##...##.....##",
    ".#######...##.....##",
    ".######.....#.....##",
    "###..##....##.....##",
    "##...##....##.....##",
    "##....##..###.....##",
    "##....######.....##.",
    ".##.....###.....###.",
    ".##.............##..",
    "..###.........###...",
    "..#####.....####....",
    "....###########.....",
    "......#######.......",
  ],
  6: [
    ".......#######......",
    ".....############...",
    "....###........###..",
    "...##...........##..",
    "..##.............##.",
    "..##....#####....##.",
    ".##.....######...##.",
    ".##....###.###...##.",
    ".##....############.",
    ".#.....###########..",
    "##............####..",
    "##..............##..",
    "##.......##......##.",
    "##......####.....##.",
    "##.....######.....##",
    "##.....##..##.....##",
    "##.....##...#.....##",
    "##.....##...#.....##",
    ".#.....##...#.....##",
    ".##....##..##.....##",
    ".##....##..##.....##",
    ".##.....#####....##.",
    "..##....####.....##.",
    "..###...........###.",
    "...###.........###..",
    "....####.....####...",
    ".....###########....",
    ".......#######......",
  ],
  7: [
    "..###############...",
    ".##################.",
    "##...............###",
    "##................##",
    "##................##",
    "##................##",
    ".###########......##",
    "..##########.....##.",
    ".........###.....##.",
    ".........##.....##..",
    ".........##.....##..",
    "........##.....##...",
    "........##.....##...",
    ".......##......##...",
    ".......##.....##....",
    "......###.....##....",
    "......##.....##.....",
    "......##.....##.....",
    ".....##.....##......",
    ".....##.....##......",
    "....##.....###......",
    "....##.....##.......",
    "...##......##.......",
    "...##.....##........",
    "....#.....##........",
    "....##...##.........",
    ".....######.........",
    "......###...........",
  ],
  8: [
    ".......######.......",
    ".....##########.....",
    "...####......####...",
    "...##..........###..",
    "..##............##..",
    "..#.....####.....##.",
    ".##.....####.....##.",
    ".##.....####.....##.",
    ".##.....##.#.....##.",
    ".##.....####.....##.",
    "..#.....####.....##.",
    "..##.....##.....##..",
    "..##............##..",
    "..###..........###..",
    ".##..............##.",
    ".##.....####.....##.",
    "##.....######.....##",
    "##.....##..##.....##",
    "##.....##..##.....##",
    "##.....##..##.....##",
    "##.....##..##.....##",
    "##.....######.....##",
    ".##.....####.....##.",
    ".###.............##.",
    "..###...........##..",
    "...####......####...",
    "....############....",
    ".......#######......",
  ],
  9: [
    ".......######.......",
    "....############....",
    "...####......####...",
    "..###..........###..",
    "..##......#.....##..",
    ".##.....####.....##.",
    ".##....######....##.",
    "##.....##..##....##.",
    "##.....##..##.....##",
    "##.....##..##.....##",
    "##.....##..##.....##",
    "##.....##..##.....##",
    "##.....##..##.....##",
    "##.....######.....##",
    ".##.....####......##",
    ".##...............##",
    "..##..............##",
    "..####......#.....##",
    "..###########.....##",
    "..###########....##.",
    ".##...##..###....##.",
    ".##...######.....##.",
    ".##....####.....##..",
    ".##.............##..",
    "..##..........###...",
    "...####.....####....",
    "....###########.....",
    "......#######.......",
  ],
};
var ChainDigitAspect = {
  0: 0.77,
  1: 0.5,
  2: 0.8,
  3: 0.77,
  4: 0.77,
  5: 0.77,
  6: 0.77,
  7: 0.76,
  8: 0.77,
  9: 0.76,
};
const ChainGridW = 20;
const ChainGridH = 28;
var chainTemplates = null;
var chainTemplatesDilated = null;
function chainDilate(bm) {
  const out = new Uint8Array(bm.length);
  for (let y = 0; y < ChainGridH; y++) {
    for (let x = 0; x < ChainGridW; x++) {
      const i = y * ChainGridW + x;
      if (
        bm[i] ||
        (x > 0 && bm[i - 1]) ||
        (x < ChainGridW - 1 && bm[i + 1]) ||
        (y > 0 && bm[i - ChainGridW]) ||
        (y < ChainGridH - 1 && bm[i + ChainGridW])
      ) {
        out[i] = 1;
      }
    }
  }
  return out;
}
function chainLoadTemplates() {
  if (chainTemplates !== null) {
    return true;
  }
  const t = {};
  const d = {};
  let any = false;
  for (const digit in ChainDigits) {
    const rows = ChainDigits[digit];
    if (rows.length !== ChainGridH) {
      continue;
    }
    const bm = new Uint8Array(ChainGridW * ChainGridH);
    for (let y = 0; y < ChainGridH; y++) {
      for (let x = 0; x < ChainGridW; x++) {
        bm[y * ChainGridW + x] = rows[y].charAt(x) === "#" ? 1 : 0;
      }
    }
    t[digit] = bm;
    d[digit] = chainDilate(bm);
    any = true;
  }
  if (!any) {
    return false;
  }
  chainTemplates = t;
  chainTemplatesDilated = d;
  return true;
}
function chainNormalise(bits, w, h) {
  const out = new Uint8Array(ChainGridW * ChainGridH);
  for (let gy = 0; gy < ChainGridH; gy++) {
    const y0 = (gy * h) / ChainGridH;
    const y1 = ((gy + 1) * h) / ChainGridH;
    for (let gx = 0; gx < ChainGridW; gx++) {
      const x0 = (gx * w) / ChainGridW;
      const x1 = ((gx + 1) * w) / ChainGridW;
      let acc = 0;
      let tot = 0;
      for (let yy = Math.floor(y0); yy < Math.min(h, Math.ceil(y1)); yy++) {
        const fy = Math.min(y1, yy + 1) - Math.max(y0, yy);
        for (let xx = Math.floor(x0); xx < Math.min(w, Math.ceil(x1)); xx++) {
          const fx = Math.min(x1, xx + 1) - Math.max(x0, xx);
          acc += fx * fy * bits[yy * w + xx];
          tot += fx * fy;
        }
      }
      out[gy * ChainGridW + gx] = tot > 0 && acc / tot >= 0.5 ? 1 : 0;
    }
  }
  return out;
}
function chainScore(cand, candDilated, tmpl, tmplDilated) {
  let onTemplate = 0;
  let candCells = 0;
  let onCand = 0;
  let tmplCells = 0;
  for (let i = 0; i < cand.length; i++) {
    if (cand[i]) {
      candCells++;
      if (tmplDilated[i]) {
        onTemplate++;
      }
    }
    if (tmpl[i]) {
      tmplCells++;
      if (candDilated[i]) {
        onCand++;
      }
    }
  }
  return (
    0.5 *
    (onTemplate / Math.max(1, candCells) + onCand / Math.max(1, tmplCells))
  );
}
function chainInStyle(c, st) {
  return (
    c.b >= st.lo.b &&
    c.b <= st.hi.b &&
    c.g >= st.lo.g &&
    c.g <= st.hi.g &&
    c.r >= st.lo.r &&
    c.r <= st.hi.r
  );
}
function chainBestDigit(bits, bw, bh, from, to) {
  const cfg = ChainCounterConfig;
  let minX = to;
  let maxX = from - 1;
  let minY = bh;
  let maxY = -1;
  for (let y = 0; y < bh; y++) {
    for (let x = from; x < to; x++) {
      if (!bits[y * bw + x]) {
        continue;
      }
      if (x < minX) {
        minX = x;
      }
      if (x > maxX) {
        maxX = x;
      }
      if (y < minY) {
        minY = y;
      }
      if (y > maxY) {
        maxY = y;
      }
    }
  }
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  if (maxY < 0 || h < 0.7 * cfg.boxHeight.min || w < 3) {
    return null;
  }
  const sub = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      sub[y * w + x] = bits[(minY + y) * bw + minX + x];
    }
  }
  const cand = chainNormalise(sub, w, h);
  const candDilated = chainDilate(cand);
  const aspect = w / h;
  let best = -1;
  let second = -1;
  let digit = "";
  for (const d in chainTemplates) {
    let s = chainScore(
      cand,
      candDilated,
      chainTemplates[d],
      chainTemplatesDilated[d],
    );
    const off = Math.abs(aspect - ChainDigitAspect[d]);
    if (off > cfg.aspectSlack) {
      s -= 0.5 * off;
    }
    if (s > best) {
      second = best;
      best = s;
      digit = d;
    } else if (s > second) {
      second = s;
    }
  }
  return { x: minX, y: minY, w, h, digit, score: best, margin: best - second };
}
function chainDigitsOn(img, boxes, tsumWidth, st, top) {
  const cfg = ChainCounterConfig;
  const size = getImageSize(img);
  const hits = [];
  const ring = cfg.plateRing;
  const sized = [];
  for (let b = 0; b < boxes.length; b++) {
    const box = boxes[b];
    if (
      box.height < cfg.boxHeight.min ||
      box.height > cfg.boxHeight.max ||
      box.width < cfg.boxWidth.min ||
      box.width > cfg.mergedAspect * box.height
    ) {
      continue;
    }
    if (top + box.y + box.height / 2 < cfg.hudBand * tsumWidth) {
      continue;
    }
    sized.push(box);
  }
  const probe = [];
  const at = function (x, y) {
    return {
      x: Math.min(size.width - 1, Math.max(0, Math.floor(x))),
      y: Math.min(size.height - 1, Math.max(0, Math.floor(y))),
    };
  };
  for (let b = 0; b < sized.length; b++) {
    const box = sized[b];
    for (let k = 0; k < 4; k++) {
      const fx = box.x - 2 + ((box.width + 3) * k) / 3;
      const fy = box.y - 2 + ((box.height + 3) * k) / 3;
      probe.push(
        at(fx, box.y - 2),
        at(fx, box.y + box.height + 1),
        at(box.x - 2, fy),
        at(box.x + box.width + 1, fy),
      );
    }
  }
  const probed = probe.length > 0 ? getImageColors(img, probe) : [];
  for (let b = 0; b < sized.length; b++) {
    const box = sized[b];
    let plate = 0;
    for (let k = 0; k < 16; k++) {
      const c = probed[b * 16 + k];
      if (Math.min(c.r, c.g, c.b) >= cfg.plateFloor) {
        plate++;
      }
    }
    if (plate < cfg.plateProbeFrac * 16) {
      continue;
    }
    const x0 = Math.max(0, box.x - ring);
    const y0 = Math.max(0, box.y - ring);
    const x1 = Math.min(size.width, box.x + box.width + ring);
    const y1 = Math.min(size.height, box.y + box.height + ring);
    const pts = [];
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        pts.push({ x, y });
      }
    }
    const colors = getImageColors(img, pts);
    const w = x1 - x0;
    let white = 0;
    let frame = 0;
    const bits = new Uint8Array(box.width * box.height);
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const c = colors[(y - y0) * w + (x - x0)];
        const inside =
          x >= box.x &&
          x < box.x + box.width &&
          y >= box.y &&
          y < box.y + box.height;
        if (inside) {
          if (chainInStyle(c, st)) {
            bits[(y - box.y) * box.width + (x - box.x)] = 1;
          }
        } else {
          frame++;
          if (Math.min(c.r, c.g, c.b) >= cfg.plateFloor) {
            white++;
          }
        }
      }
    }
    if (frame === 0 || white / frame < cfg.plateFrac) {
      continue;
    }
    let read = [];
    let readScore = -1;
    if (box.width <= cfg.boxWidth.max) {
      const one = chainBestDigit(bits, box.width, box.height, 0, box.width);
      if (one !== null) {
        read = [one];
        readScore = one.score;
      }
    }
    if (box.width >= 0.9 * box.height) {
      for (
        let k = Math.floor(0.3 * box.width);
        k <= Math.floor(0.7 * box.width);
        k++
      ) {
        const l = chainBestDigit(bits, box.width, box.height, 0, k);
        const r = chainBestDigit(bits, box.width, box.height, k, box.width);
        if (l === null || r === null) {
          continue;
        }
        const s = (l.score + r.score) / 2;
        if (s > readScore) {
          read = [l, r];
          readScore = s;
        }
      }
    }
    let ok = read.length > 0;
    for (let i = 0; i < read.length; i++) {
      if (read[i].score < cfg.minScore || read[i].margin < cfg.minMargin) {
        ok = false;
      }
    }
    if (!ok) {
      continue;
    }
    for (let i = 0; i < read.length; i++) {
      read[i].x += box.x;
      read[i].y += box.y;
      hits.push(read[i]);
    }
  }
  return hits;
}
function chainDedupe(hits) {
  hits.sort(function (a, b) {
    return b.score - a.score;
  });
  const kept = [];
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i];
    let dup = false;
    for (let k = 0; k < kept.length && !dup; k++) {
      dup =
        Math.abs(h.x + h.w / 2 - kept[k].x - kept[k].w / 2) < 0.4 * h.h &&
        Math.abs(h.y + h.h / 2 - kept[k].y - kept[k].h / 2) < 0.4 * h.h;
    }
    if (!dup) {
      kept.push(h);
    }
  }
  return kept;
}
function chainNumbersOf(hits) {
  const cfg = ChainCounterConfig;
  hits.sort(function (a, b) {
    return a.x - b.x;
  });
  const nums = [];
  const digits = [];
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i];
    let joined = false;
    for (let n = 0; n < nums.length; n++) {
      const g = nums[n];
      const gap = h.x - (g.x + g.w);
      if (
        Math.abs(h.y + h.h / 2 - (g.y + g.h / 2)) < 0.5 * h.h &&
        gap >= -2 &&
        gap < cfg.digitGap * h.h
      ) {
        digits[n] += h.digit;
        const top = Math.min(g.y, h.y);
        g.h = Math.max(g.y + g.h, h.y + h.h) - top;
        g.y = top;
        g.w = h.x + h.w - g.x;
        g.score = Math.min(g.score, h.score);
        g.margin = Math.min(g.margin, h.margin);
        joined = true;
        break;
      }
    }
    if (!joined) {
      nums.push({
        value: 0,
        x: h.x,
        y: h.y,
        w: h.w,
        h: h.h,
        score: h.score,
        margin: h.margin,
      });
      digits.push(h.digit);
    }
  }
  for (let n = 0; n < nums.length; n++) {
    nums[n].value = parseInt(digits[n], 10);
  }
  return nums;
}
function chainCounterRead(ts, route) {
  const cfg = ChainCounterConfig;
  const from = Date.now();
  const none = {
    value: null,
    x: -1,
    y: -1,
    score: 0,
    margin: 0,
    found: 0,
    others: [],
    ms: 0,
  };
  if (!chainLoadTemplates()) {
    none.ms = Date.now() - from;
    return none;
  }
  const scale = cfg.scanWidth / ts.playResizeWidth;
  let rx = 0;
  let ry = 0;
  let rw = cfg.scanWidth;
  let rh = cfg.scanWidth;
  if (route !== null && route.length > 0) {
    const tw = Config.tsumWidth * scale;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (
      let r = Math.max(0, route.length - cfg.nearTail);
      r < route.length;
      r++
    ) {
      x0 = Math.min(x0, route[r].x * scale);
      y0 = Math.min(y0, route[r].y * scale);
      x1 = Math.max(x1, route[r].x * scale);
      y1 = Math.max(y1, route[r].y * scale);
    }
    rx = Math.max(0, Math.floor(x0 - cfg.nearMargin.side * tw));
    ry = Math.max(0, Math.floor(y0 - cfg.nearMargin.up * tw));
    rw = Math.min(cfg.scanWidth, Math.ceil(x1 + cfg.nearMargin.side * tw)) - rx;
    rh = Math.min(cfg.scanWidth, Math.ceil(y1 + cfg.nearMargin.side * tw)) - ry;
  }
  const f = ts.playWidth / cfg.scanWidth;
  const same = ts.playWidth === cfg.scanWidth;
  const img = getScreenshotModify(
    ts.playOffsetX + Math.round(rx * f),
    ts.playOffsetY + Math.round(ry * f),
    Math.round(rw * f),
    Math.round(rh * f),
    same ? 0 : rw,
    same ? 0 : rh,
    100,
  );
  if (!img) {
    none.ms = Date.now() - from;
    return none;
  }
  let mask = null;
  let nums;
  try {
    const hits = [];
    for (let i = 0; i < cfg.styles.length; i++) {
      const st = cfg.styles[i];
      mask = inRange(
        img,
        st.lo.b,
        st.lo.g,
        st.lo.r,
        0,
        st.hi.b,
        st.hi.g,
        st.hi.r,
        255,
      );
      if (!mask) {
        mask = null;
        continue;
      }
      const boxes = findContours(mask, cfg.minArea, 0);
      releaseImage(mask);
      mask = null;
      const found = chainDigitsOn(img, boxes, Config.tsumWidth * scale, st, ry);
      for (let k = 0; k < found.length; k++) {
        hits.push(found[k]);
      }
    }
    nums = chainNumbersOf(chainDedupe(hits));
    for (let n = 0; n < nums.length; n++) {
      nums[n].x += rx;
      nums[n].y += ry;
    }
  } finally {
    if (mask != null) {
      releaseImage(mask);
    }
    releaseImage(img);
  }
  if (nums.length === 0) {
    none.ms = Date.now() - from;
    return none;
  }
  let pick = 0;
  let pickD = Infinity;
  for (let i = 0; i < nums.length; i++) {
    const cx = nums[i].x + nums[i].w / 2;
    const cy = nums[i].y + nums[i].h / 2;
    let d = -nums[i].score;
    if (route !== null && route.length > 0) {
      d = Infinity;
      for (let r = 0; r < route.length; r++) {
        const dx = route[r].x * scale - cx;
        const dy = route[r].y * scale - cy;
        if (dx * dx + dy * dy < d) {
          d = dx * dx + dy * dy;
        }
      }
    }
    if (d < pickD) {
      pickD = d;
      pick = i;
    }
  }
  const others = [];
  for (let i = 0; i < nums.length; i++) {
    if (i === pick) {
      continue;
    }
    others.push(
      nums[i].value,
      Math.round((nums[i].x + nums[i].w / 2) / scale),
      Math.round((nums[i].y + nums[i].h / 2) / scale),
    );
  }
  const chosen = nums[pick];
  return {
    value: chosen.value,
    x: Math.round((chosen.x + chosen.w / 2) / scale),
    y: Math.round((chosen.y + chosen.h / 2) / scale),
    score: Math.round(chosen.score * 1e3) / 1e3,
    margin: Math.round(chosen.margin * 1e3) / 1e3,
    found: nums.length,
    others,
    ms: Date.now() - from,
  };
}
function chainRouteCentres(path) {
  const half = Config.tsumWidth / 2;
  const out = [];
  for (let i = 0; i < path.length; i++) {
    out.push({ x: path[i].x + half, y: path[i].y + half });
  }
  return out;
}
function chainCountDetail(count) {
  return {
    x: count.x,
    y: count.y,
    score: count.score,
    margin: count.margin,
    found: count.found,
    others: count.others,
    ms: count.ms,
  };
}
var SkillHandlers = {};
function registerSkill(handler) {
  for (let i = 0; i < handler.types.length; i++) {
    SkillHandlers[handler.types[i]] = handler;
  }
}
function skillRandomizeAndWait(ts) {
  ts.tap(Button.fan, 100);
  ts.settleBoard(ts.skillInterval - 100);
}
function skillBareTapActivates(skillType) {
  const handler = SkillHandlers[skillType];
  return !!(handler && handler.bareTapActivates);
}
function skillSweepsBubbles(skillType) {
  const handler = SkillHandlers[skillType];
  return !!(handler && handler.sweepsBubbles);
}
function skillStillRunning(ts) {
  if (
    ts.skillReactivationMs > 0 &&
    ts.skillActivatedAt > 0 &&
    Date.now() - ts.skillActivatedAt < ts.skillReactivationMs
  ) {
    return true;
  }
  const handler = SkillHandlers[ts.skillType];
  return !!(handler && handler.stillRunning && handler.stillRunning(ts));
}
function skillReadsChainCounter(ts) {
  const handler = SkillHandlers[ts.skillType];
  const reads = handler && handler.readsChainCounter;
  return typeof reads === "function" ? reads(ts) : !!reads;
}
function skillScalesBoard(ts) {
  const handler = SkillHandlers[ts.skillType];
  return !!(handler && handler.scalesBoard);
}
function skillWatchScan(ts, img) {
  const handler = SkillHandlers[ts.skillType];
  return !!(handler && handler.watchScan && handler.watchScan(ts, img));
}
function skillColorBlur(ts) {
  const handler = SkillHandlers[ts.skillType];
  return handler && handler.colorBlur ? handler.colorBlur : TsumColorBlur;
}
function skillClaimsBubbles(ts) {
  const handler = SkillHandlers[ts.skillType];
  return !!(handler && handler.claimsBubbles && handler.claimsBubbles(ts));
}
function skillPopBubblesAfterChain(ts, chainLength) {
  const handler = SkillHandlers[ts.skillType];
  return handler && handler.popBubblesAfterChain
    ? handler.popBubblesAfterChain(ts, chainLength)
    : 0;
}
function skillChainLimits(ts) {
  const handler = SkillHandlers[ts.skillType];
  const limits = handler && handler.chainLimits;
  return typeof limits === "function" ? limits(ts) : limits;
}
function skillMyTsumPriority(ts) {
  return ts.prioritizeMyTsum && !ts.myTsumPriorityHeld;
}
Tsum.prototype.setMyTsumPriority = function (enabled) {
  const held = !enabled;
  if (this.myTsumPriorityHeld === held) {
    return;
  }
  this.myTsumPriorityHeld = held;
  logDebug("skill.myTsumPriority.hold", { held });
};
function skillMaxChain(ts) {
  const limits = skillChainLimits(ts);
  return limits && typeof limits.maxChain === "number"
    ? limits.maxChain
    : Config.maxChain;
}
function skillClusterSlots(ts) {
  const handler = SkillHandlers[ts.skillType];
  const slots = handler && handler.extraClusterSlots;
  const extra = typeof slots === "function" ? slots(ts) : slots;
  return (
    ts.uniqueTsumCount -
    1 +
    (typeof extra === "number" ? extra : 0) +
    lorcanaExtraClusterSlots(ts)
  );
}
function skillMaxChainsPerScan(ts) {
  const limits = skillChainLimits(ts);
  return limits && typeof limits.maxChainsPerScan === "number"
    ? limits.maxChainsPerScan
    : ts.maxChainsPerScan;
}
function skillOrderPaths(ts, paths, board) {
  const handler = SkillHandlers[ts.skillType];
  if (!handler || !handler.orderPaths) {
    return paths;
  }
  return handler.orderPaths(ts, paths, board);
}
function skillMedian(values) {
  const sorted = values.slice().sort(function (a, b) {
    return a - b;
  });
  return sorted[(sorted.length - 1) >> 1];
}
function skillFloorRead(ts, board, grid, step) {
  const half = Config.tsumWidth / 2;
  const pts = [];
  for (let c = 0; c < board.length; c++) {
    for (let i = -grid; i <= grid; i++) {
      for (let j = -grid; j <= grid; j++) {
        pts.push({
          x: Math.round(board[c].x + half + i * step),
          y: Math.round(board[c].y + half + j * step),
        });
      }
    }
  }
  const img = ts.playScreenshotSquare();
  let colors;
  try {
    colors = getImageColors(img, pts);
  } finally {
    releaseImage(img);
  }
  const per = (2 * grid + 1) * (2 * grid + 1);
  const out = [];
  for (let c = 0; c < board.length; c++) {
    const floors = [];
    for (let k = 0; k < per; k++) {
      const col = colors[c * per + k];
      floors.push(Math.min(col.r, col.g, col.b));
    }
    out.push(skillMedian(floors));
  }
  return out;
}
var SkillNotActiveColors = [
  { a: 0, b: 157, g: 112, r: 85 },
  { a: 0, b: 181, g: 139, r: 72 },
  { a: 0, b: 128, g: 73, r: 16 },
  { a: 0, b: 178, g: 153, r: 3 },
  { a: 0, b: 255, g: 215, r: 33 },
];
function classifySkillGauge(c) {
  let matchesTight = false,
    matchesLoose = false;
  for (let i = 0; i < SkillNotActiveColors.length; i++) {
    const nc = SkillNotActiveColors[i];
    if (isSameColor(nc, c, 25)) {
      matchesTight = true;
    }
    if (isSameColor(nc, c, 60)) {
      matchesLoose = true;
    }
  }
  if (!matchesLoose) {
    return "active";
  }
  if (!matchesTight) {
    return "almost";
  }
  return "far";
}
const SkillSmokeProbes = [
  { x: 300, y: 1885 },
  { x: 780, y: 1885 },
  { x: 30, y: 1700 },
  { x: 1050, y: 1700 },
];
function isSkillSmoke(c) {
  const green = c.g >= 150 && c.r <= 60 && c.b <= 100;
  const purple = c.g <= 40 && c.r >= 100 && c.b >= 150;
  return green || purple;
}
function isSkillSmokeLoose(c) {
  const green = c.g >= 110 && c.g - c.r >= 70 && c.g - c.b >= 50;
  const purple = c.g <= 50 && c.r >= 60 && c.b >= 110 && c.b - c.g >= 90;
  return green || purple;
}
Tsum.prototype.checkSkillReadiness = function (img, skillButton) {
  const smoke = this.getColors(img, SkillSmokeProbes);
  if (
    (isSkillSmoke(smoke[0]) && isSkillSmoke(smoke[1])) ||
    (isSkillSmokeLoose(smoke[2]) && isSkillSmokeLoose(smoke[3]))
  ) {
    return "far";
  }
  return classifySkillGauge(this.getColor(img, skillButton));
};
const SkillGaugeCropRadius = 24;
Tsum.prototype.checkSkillReadinessFast = function () {
  const center = this.toRealXY(Button.gameSkill1.x, Button.gameSkill1.y);
  const r = Math.max(
    4,
    Math.floor(SkillGaugeCropRadius * this.captureGameRatio),
  );
  const x = Math.max(0, center.x - r);
  const y = Math.max(0, center.y - r);
  const img = getScreenshotModify(x, y, r * 2, r * 2, 0, 0, 100);
  try {
    return classifySkillGauge(getImageColor(img, center.x - x, center.y - y));
  } finally {
    releaseImage(img);
  }
};
Tsum.prototype.fanWouldBeWasted = function () {
  const img = this.screenshot();
  try {
    return this.checkSkillReadiness(img, Button.gameSkill1) !== "far";
  } finally {
    releaseImage(img);
  }
};
const SkillOverloadProbeIntervalMs = 40;
const SkillOverloadCooldownMs = 1500;
Tsum.prototype.maybeAutoTapSkill = function (board) {
  if (!this.skillAutoTap) {
    return false;
  }
  if (skillStillRunning(this)) {
    return false;
  }
  const now = Date.now();
  const handler = SkillHandlers[this.skillType];
  const overload = !!(handler && handler.overloadProbe);
  if (overload && now < this._skillCooldownUntil) {
    return false;
  }
  const interval = overload
    ? SkillOverloadProbeIntervalMs
    : this.skillAutoTapInterval;
  if (now - this._lastSkillAutoTap < interval) {
    return false;
  }
  this._lastSkillAutoTap = now;
  if (
    skillBareTapActivates(this.skillType) &&
    this.skillSettleMs <= 0 &&
    this.skillReactivationMs <= 0
  ) {
    this.tap(Button.gameSkill1, 10);
    if (
      this.gameBubbles.length > 0 &&
      Date.now() >= this.bubbleHoldUntil &&
      this.checkSkillReadinessFast() === "active"
    ) {
      logDebug("skill.blindTapFired", { bubbles: this.gameBubbles.length });
      this.holdBubblesAfterSkill(Date.now());
      this.gameBubbles = [];
    }
    return false;
  }
  let status;
  if (overload) {
    status = this.checkSkillReadinessFast();
  } else {
    const img = this.screenshot();
    try {
      status = this.checkSkillReadiness(img, Button.gameSkill1);
    } finally {
      releaseImage(img);
    }
  }
  if (status !== "active") {
    return false;
  }
  const fired = this.useSkill(board, overload);
  if (overload) {
    this._skillCooldownUntil = Date.now() + SkillOverloadCooldownMs;
    logDebug("skill.overloadProbe", { fired, durationMs: Date.now() - now });
  }
  return fired;
};
function skillWaitOutEndingFever(ts) {
  let feverAlmostOver = null;
  do {
    if (feverAlmostOver) {
      ts.sleep(100);
    }
    const bar = FeverBar;
    const offsetX = Math.floor(
      ((bar.xEnd - bar.xStart) * ts.noSkillLastFeverSec * 1e3) / bar.durationMs,
    );
    const img = ts.screenshot();
    try {
      const backdrop = FeverProbes[2];
      const p = ts.getColors(img, [
        { x: backdrop.x, y: backdrop.y },
        { x: 332, y: 1666 },
        { x: 746, y: 1666 },
        { x: bar.xStart, y: bar.y },
        { x: bar.xStart + offsetX, y: bar.y },
        { x: 155, y: 190 },
        { x: 144, y: 195 },
      ]);
      const fever1 = isSameColor(p[0], backdrop, backdrop.threshold);
      const feverRingLeft = rgb2hsv(p[1]);
      const feverRingRight = rgb2hsv(p[2]);
      const hueDifference = Math.min(
        Math.abs(feverRingLeft.h - feverRingRight.h),
        360 - Math.abs(feverRingLeft.h - feverRingRight.h),
      );
      const fever2 = hueDifference > 20;
      const feverStartColorHsv = rgb2hsv(p[3]);
      const feverEndColorHsv = rgb2hsv(p[4]);
      const nearlyDone =
        feverEndColorHsv.v < 90 ||
        Math.abs(feverStartColorHsv.v - feverEndColorHsv.v) > 10;
      const enoughSecondsRemaining = isSameColor(p[5], p[6], 60);
      feverAlmostOver =
        fever1 && fever2 && nearlyDone && enoughSecondsRemaining;
    } finally {
      releaseImage(img);
    }
  } while (feverAlmostOver);
}
const SkillReadDebounceMs = 30;
Tsum.prototype.useSkill = function (board, fast) {
  if (this.skillType === "nokill") {
    return false;
  }
  if (gPages.detect(1, 0) !== "GamePlaying") {
    return false;
  }
  if (skillStillRunning(this)) {
    logDebug("skill.stillRunning", { skill: this.skillType });
    return false;
  }
  const handler = SkillHandlers[this.skillType];
  const usesSecondButton = !!(handler && handler.usesSecondButton);
  const cropped = !!fast && !usesSecondButton;
  let skillActive2 = false;
  for (let i = 0; i < 2; i++) {
    let skillActive1;
    if (cropped) {
      skillActive1 = this.checkSkillReadinessFast() === "active";
    } else {
      const img = this.screenshot();
      try {
        skillActive1 =
          this.checkSkillReadiness(img, Button.gameSkill1) === "active";
        skillActive2 =
          usesSecondButton &&
          this.checkSkillReadiness(img, Button.gameSkill2) === "active";
      } finally {
        releaseImage(img);
      }
    }
    if (skillActive1 || skillActive2) {
      if (i === 0) {
        this.sleep(SkillReadDebounceMs);
      }
    } else {
      return false;
    }
  }
  let settleMs = 0;
  let settled;
  if (this.skillSettleMs > 0) {
    const from = Date.now();
    settled = this.settleBoard(this.skillSettleMs, 0, () => {
      this.popGameBubbles();
    });
    settleMs = Date.now() - from;
    if (!this.isRunning) {
      return false;
    }
  }
  if (this.noSkillLastFeverSec > 0) {
    skillWaitOutEndingFever(this);
  }
  logInfo("skill.use", {
    skill: this.skillType,
    skillLevel: this.skillLevel,
    settleMs,
    settled,
  });
  if (handler && handler.beforeActivate) {
    handler.beforeActivate(this);
  }
  const activatedAt = Date.now();
  this.skillActivatedAt = activatedAt;
  this.holdBubblesAfterSkill(activatedAt);
  lorcanaNoteSkillFired();
  this.tap(Button.gameSkill1);
  this.sleep(30);
  if (skillActive2) {
    this.tap(Button.gameSkill2);
    this.sleep(30);
  }
  if (handler && handler.afterActivate) {
    return handler.afterActivate(this, board, activatedAt) !== false;
  }
  skillRandomizeAndWait(this);
  return true;
};
registerSkill({
  types: ["burst"],
  bareTapActivates: true,
  afterActivate: function (ts) {
    skillRandomizeAndWait(ts);
  },
});
registerSkill({
  types: ["burst_bubbles"],
  bareTapActivates: true,
  sweepsBubbles: true,
  afterActivate: function (ts) {
    skillRandomizeAndWait(ts);
    ts.clearAllBubbles(0, 50);
  },
});
registerSkill({
  types: ["pair_tsum"],
  usesSecondButton: true,
  afterActivate: function (ts) {
    skillRandomizeAndWait(ts);
  },
});
registerSkill({
  types: ["donald", "donaldx"],
  afterActivate: function (ts) {
    for (let pass = 0; pass < 3; pass++) {
      for (
        let bx = Button.gameBubblesFrom.x - 40;
        bx <= Button.gameBubblesTo.x + 40;
        bx += 150
      ) {
        for (
          let by = Button.gameBubblesFrom.y;
          by <= Button.gameBubblesTo.y + 100;
          by += 150
        ) {
          ts.tap({ x: bx, y: by }, 10);
        }
      }
    }
  },
});
function lukeJTapTargets(ts) {
  ts.tap(Button.skillLuke1, 30);
  ts.tap(Button.skillLuke2, 30);
  ts.tap(Button.skillLuke3, 30);
  ts.tap(Button.skillLuke4, 30);
}
registerSkill({
  types: ["lukej"],
  beforeActivate: lukeJTapTargets,
  afterActivate: function (ts) {
    for (let i = 0; i < 5; i++) {
      ts.tapDown({ x: 820, y: 1200 }, 20);
      ts.moveTo({ x: 820, y: 1150 }, 20);
      if (i === 0) {
        ts.sleep(1160);
      }
      ts.sleep(350);
      ts.moveTo({ x: 825, y: 1e3 }, 20);
      ts.sleep(100);
      ts.moveTo({ x: 835, y: 800 }, 20);
      ts.sleep(100);
      ts.moveTo({ x: 845, y: 600 }, 20);
      ts.sleep(100);
      ts.moveTo({ x: 850, y: 450 }, 20);
      ts.tapUp({ x: 850, y: 420 }, 20);
      ts.sleep(20);
    }
    ts.sleep(400);
    lukeJTapTargets(ts);
    ts.sleep(400);
  },
});
registerSkill({
  types: ["marie", "missbunny", "rabbit"],
  sweepsBubbles: true,
  afterActivate: function (ts) {
    ts.clearAllBubbles(2e3, 50);
  },
});
registerSkill({
  types: ["moana"],
  sweepsBubbles: true,
  afterActivate: function (ts) {
    ts.clearAllBubbles(2500, 50);
  },
});
registerSkill({
  types: ["mickeyh2015"],
  sweepsBubbles: true,
  afterActivate: function (ts) {
    ts.clearAllBubbles(1500, 50);
  },
});
registerSkill({
  types: ["snowwhite"],
  sweepsBubbles: true,
  afterActivate: function (ts) {
    ts.clearAllBubbles(1300);
    ts.clearAllBubbles(
      10,
      50,
      (Button.gameBubblesFrom.y + Button.gameBubblesTo.y) / 2,
    );
  },
});
Tsum.prototype.useCinderellaSkill = function () {
  let path, offset, y;
  for (let i = 0; i < 5; i += 1) {
    for (offset = 0; offset <= 200; offset += 200) {
      path = [];
      for (y = 170; y >= 70; y -= 20)
        path.push({ x: Math.abs(offset - 10), y });
      for (y = 60; y <= 180; y += 20)
        path.push({ x: Math.abs(offset - 40), y });
      for (y = 180; y >= 60; y -= 20)
        path.push({ x: Math.abs(offset - 70), y });
      for (y = 60; y <= 180; y += 20)
        path.push({ x: Math.abs(offset - 100), y });
      logDebug("skill.cinderella.stroke", { stroke: i, offset });
      this.linkTsums(path);
    }
  }
  this.sleep(3e3);
  this.clearAllBubbles(
    10,
    50,
    (Button.gameBubblesFrom.y + Button.gameBubblesTo.y) / 2,
    200,
  );
};
registerSkill({
  types: ["cinderella"],
  sweepsBubbles: true,
  afterActivate: function (ts) {
    ts.sleep(1500);
    ts.useCinderellaSkill();
  },
});
registerSkill({
  types: ["woody2"],
  afterActivate: function (ts) {
    ts.sleep(1800);
    ts.tapDown({ x: 540, y: 960 }, 20);
    ts.moveTo({ x: 980, y: 960 }, 20);
    ts.sleep(50);
    for (let i = 0; i < 3; i++) {
      ts.moveTo({ x: 100, y: 960 }, 20);
      ts.sleep(420);
      ts.moveTo({ x: 980, y: 960 }, 20);
      ts.sleep(480);
    }
    ts.tapUp({ x: 980, y: 960 }, 20);
  },
});
var CabbageMickeyFaceColor = { r: 245, g: 225, b: 210 };
registerSkill({
  types: ["cabbage_mickey"],
  afterActivate: function (ts) {
    ts.sleep(3300);
    const startTime = Date.now();
    let foundMickey = false;
    let maybeMickey = null;
    let color = null;
    const maxTries = 5;
    for (let tries = 1; tries <= maxTries && !foundMickey; tries++) {
      ts.sleep(100);
      const img = ts.screenshot();
      try {
        smooth(img, 2, 5);
        for (let y = 720; y < 1380 && !foundMickey; y += 25) {
          for (let x = 120; x < 1e3 && !foundMickey; x += 60) {
            maybeMickey = { x, y };
            color = ts.getColor(img, maybeMickey);
            foundMickey =
              foundMickey || isSameColor(CabbageMickeyFaceColor, color, 20);
            if (ts.debug) {
              drawCircle(
                img,
                x / 3,
                y / 3,
                4,
                foundMickey ? 0 : 255,
                foundMickey ? 255 : 0,
                0,
                0,
              );
            }
          }
        }
        if (!foundMickey) {
          logDebug("skill.cabbageMickey.notFound", {
            tries,
            maxTries,
            shot: function () {
              if (!ts.debug) {
                return undefined;
              }
              const path =
                getStoragePath() +
                "/tmp/boardImg-cabbageMickey_not_found-" +
                ts.runTimes +
                "-" +
                tries +
                ".jpg";
              saveImage(img, path);
              return path;
            },
          });
        } else {
          if (ts.debug) {
            saveImage(
              img,
              getStoragePath() +
                "/tmp/boardImg-cabbageMickey-" +
                ts.runTimes +
                "-" +
                tries +
                ".jpg",
            );
          }
        }
      } finally {
        releaseImage(img);
      }
    }
    if (foundMickey && maybeMickey != null) {
      logDebug("skill.cabbageMickey.found", {
        x: maybeMickey.x,
        y: maybeMickey.y,
        color,
        durationMs: Date.now() - startTime,
      });
      const tapXY = { x: maybeMickey.x + 15, y: maybeMickey.y + 15 };
      for (let i = 0; i < 10; i++) ts.tap(tapXY);
      ts.sleep(1e3);
    } else {
      ts.clearAllBubbles();
    }
  },
});
const CptLyTiming60 = {
  label: "CptLY",
  activationHoldMs: 50,
  settleMs: 30,
  fanMs: 90,
  introMs: 2100,
  aimOffsetsMs: [0, 60, 570, 1080, 1640],
  aimHoldMs: 10,
  bubbleSweepStartMs: 600,
  bubbleSweepLineMs: 300,
};
const CptLyTiming120 = {
  ...CptLyTiming60,
  label: "CptLY120",
  introMs: 2100,
  aimOffsetsMs: [0, 50, 540, 930, 1420],
  bubbleSweepStartMs: 300,
  bubbleSweepLineMs: 150,
};
function cptLyAimAtMs(t) {
  const first = t.activationHoldMs + t.settleMs + t.fanMs + t.introMs;
  const at = [];
  for (let i = 0; i < t.aimOffsetsMs.length; i++) {
    at.push(first + t.aimOffsetsMs[i]);
  }
  return at;
}
Tsum.prototype.useCptLySkill = function (activatedAt, timing) {
  const t = timing || CptLyTiming60;
  const aimAt = cptLyAimAtMs(t);
  const t0 = activatedAt || Date.now();
  const lag = Date.now() - t0;
  if (lag > 100) {
    logDebug("skill.cptLy.enteredLate", { table: t.label, lagMs: lag });
  }
  this.sleep(200);
  this.tap(Button.fan, t.fanMs);
  this.tap(Button.fan, t.fanMs);
  this.sleepUntil(t0 + aimAt[0]);
  this.tap(Button.skillCptLy1, t.aimHoldMs);
  this.sleepUntil(t0 + aimAt[1]);
  this.tap(Button.skillCptLy2, t.aimHoldMs);
  if (this.skillLevel >= 2) {
    this.sleepUntil(t0 + aimAt[2]);
    this.tap(Button.skillCptLy3, t.aimHoldMs);
  }
  if (this.skillLevel >= 4) {
    this.sleepUntil(t0 + aimAt[3]);
    this.tap(Button.skillCptLy3, t.aimHoldMs);
  }
  if (this.skillLevel === 6) {
    this.sleepUntil(t0 + aimAt[4]);
    this.tap(Button.skillCptLy3, t.aimHoldMs);
  }
  if (this.checkSkillReadinessFast() !== "active") {
    return;
  }
  logInfo("skill.readyAgain", { skill: this.skillType });
  this.clearAllBubbles(50, 0, 1e3, 10);
};
registerSkill({
  types: ["buzzl"],
  overloadProbe: true,
  sweepsBubbles: false,
  afterActivate: function (ts, _board, activatedAt) {
    ts.useCptLySkill(activatedAt, CptLyTiming60);
  },
});
registerSkill({
  types: ["buzzl_120"],
  overloadProbe: true,
  sweepsBubbles: false,
  afterActivate: function (ts, _board, activatedAt) {
    ts.useCptLySkill(activatedAt, CptLyTiming120);
  },
});
registerSkill({
  types: ["mcqueenplus"],
  beforeActivate: function (ts) {
    ts.sleep(200);
  },
  afterActivate: function (ts) {
    ts.sleep(2e3);
    for (let i = 1; i <= 20; i += 1) {
      ts.sleep(50);
      const img = ts.playScreenshotSquare();
      try {
        const color = getImageColor(img, 120, 184);
        if (isSameColor({ r: 245, g: 0, b: 0 }, color, 10)) {
          ts.tap({ x: 670, y: 1050 }, 10);
          i = 20;
        }
      } finally {
        releaseImage(img);
      }
    }
    ts.sleep(2500);
  },
});
var NbcDice = {
  greenMin: 0.075,
  pollMs: 40,
  scan: 540,
  faceMinArea: 1500,
  rest: [
    { x: 124, y: 246 },
    { x: 294, y: 166 },
  ],
  restTolerance: 14,
  stableReads: 2,
  settleMs: 250,
  pipMinRel: 0.006,
  pipMaxRel: 0.06,
  pipMinFill: 0.45,
  pipMaxY: 0.8,
  ringPad: 4,
  landWaitMs: 4e3,
  rethrowWaitMs: 800,
  clearWaitMs: 3e3,
  goneMs: 500,
  rerollBelow: 7,
};
var NbcFaceRed = { lo: { r: 140, g: 0, b: 0 }, hi: { r: 255, g: 60, b: 90 } };
var NbcPip = { lo: { r: 18, g: 0, b: 0 }, hi: { r: 125, g: 16, b: 16 } };
var NbcGreen = { lo: { r: 0, g: 180, b: 0 }, hi: { r: 170, g: 255, b: 150 } };
function nbcCapture(ts, width) {
  const img = getScreenshotModify(
    ts.playOffsetX,
    ts.playOffsetY,
    ts.playWidth,
    ts.playHeight,
    width,
    width,
    100,
  );
  return img ? img : null;
}
function nbcMask(img, range) {
  const m = inRange(
    img,
    range.lo.b,
    range.lo.g,
    range.lo.r,
    0,
    range.hi.b,
    range.hi.g,
    range.hi.r,
    255,
  );
  return m ? m : null;
}
function nbcLargestBlob(img, range) {
  const mask = nbcMask(img, range);
  if (!mask) {
    return 0;
  }
  try {
    const boxes = findContours(mask, 50, 0);
    let best = 0;
    for (let i = 0; i < boxes.length; i++) {
      best = Math.max(best, boxes[i].area);
    }
    return best;
  } finally {
    releaseImage(mask);
  }
}
function nbcOogieSeen(img) {
  const size = getImageSize(img);
  const green = nbcLargestBlob(img, NbcGreen) / (size.width * size.height);
  return green >= NbcDice.greenMin ? green : 0;
}
function nbcIsFaceRed(c) {
  return (
    c.r >= NbcFaceRed.lo.r && c.g <= NbcFaceRed.hi.g && c.b <= NbcFaceRed.hi.b
  );
}
function nbcCountPips(img, face) {
  const cfg = NbcDice;
  const y0 = Math.max(0, face.y - 6);
  const crop = cropImage(
    img,
    face.x,
    y0,
    face.width,
    face.y + face.height - y0,
  );
  let mask = null;
  try {
    mask = nbcMask(crop, NbcPip);
    if (!mask) {
      return 0;
    }
    const blobs = findContours(mask, 1, 0);
    const box = face.width * face.height;
    const pips = [];
    for (let i = 0; i < blobs.length; i++) {
      const b = blobs[i];
      const rel = b.area / box;
      if (rel < cfg.pipMinRel || rel > cfg.pipMaxRel) {
        continue;
      }
      if (b.area / (b.width * b.height) < cfg.pipMinFill) {
        continue;
      }
      if (b.height > b.width * 1.05) {
        continue;
      }
      if (y0 + b.y + b.height / 2 - face.y > face.height * cfg.pipMaxY) {
        continue;
      }
      pips.push(b);
    }
    if (pips.length === 0) {
      return 0;
    }
    const pts = [];
    for (let i = 0; i < pips.length; i++) {
      const b = pips[i];
      const cx = face.x + b.x + Math.floor(b.width / 2);
      const cy = y0 + b.y + Math.floor(b.height / 2);
      const dx = Math.floor(b.width / 2) + cfg.ringPad;
      const dy = Math.floor(b.height / 2) + cfg.ringPad;
      for (let d = -2; d <= 2; d += 2) {
        pts.push({ x: cx - dx, y: cy + d });
      }
      for (let d = -2; d <= 2; d += 2) {
        pts.push({ x: cx + dx, y: cy + d });
      }
      for (let d = -2; d <= 2; d += 2) {
        pts.push({ x: cx + d, y: cy - dy });
      }
      for (let d = -2; d <= 2; d += 2) {
        pts.push({ x: cx + d, y: cy + dy });
      }
    }
    const c = getImageColors(img, pts);
    const side = (i, s) => {
      const k = i * 12 + s * 3;
      return (
        nbcIsFaceRed(c[k]) || nbcIsFaceRed(c[k + 1]) || nbcIsFaceRed(c[k + 2])
      );
    };
    let n = 0;
    for (let i = 0; i < pips.length; i++) {
      if (side(i, 0) && side(i, 1) && (side(i, 2) || side(i, 3))) {
        n++;
      }
    }
    return n;
  } finally {
    if (mask) {
      releaseImage(mask);
    }
    releaseImage(crop);
  }
}
function nbcLook(ts) {
  const cfg = NbcDice;
  const img = nbcCapture(ts, cfg.scan);
  if (!img) {
    return { dice: null, busy: true };
  }
  try {
    const mask = nbcMask(img, NbcFaceRed);
    if (!mask) {
      return { dice: null, busy: true };
    }
    let faces;
    try {
      faces = findContours(mask, cfg.faceMinArea, 0);
    } finally {
      releaseImage(mask);
    }
    const busy = faces.length > 0 || nbcOogieSeen(img) > 0;
    const pips = [];
    for (let d = 0; d < cfg.rest.length; d++) {
      const rest = cfg.rest[d];
      let face = null;
      for (let i = 0; i < faces.length; i++) {
        if (
          Math.abs(faces[i].x - rest.x) <= cfg.restTolerance &&
          Math.abs(faces[i].y - rest.y) <= cfg.restTolerance
        ) {
          face = faces[i];
        }
      }
      if (!face) {
        return { dice: null, busy };
      }
      const n = nbcCountPips(img, face);
      if (n < 1 || n > 6) {
        return { dice: null, busy };
      }
      pips.push(n);
    }
    return { dice: pips, busy };
  } finally {
    releaseImage(img);
  }
}
function nbcSaveRoll(ts, dice) {
  const img = nbcCapture(ts, NbcDice.scan);
  if (!img) {
    return;
  }
  try {
    saveImage(
      img,
      ts.storagePath +
        "/tmp/nbc-dice-" +
        Date.now() +
        "-" +
        dice.join("") +
        ".png",
    );
  } catch (e) {
  } finally {
    releaseImage(img);
  }
}
function nbcWaitFor(ts, ms, done) {
  const until = Date.now() + ms;
  while (ts.isRunning && Date.now() < until) {
    if (done()) {
      return true;
    }
    ts.sleep(NbcDice.pollMs);
  }
  return false;
}
function nbcPlayDice(ts) {
  const cfg = NbcDice;
  let rerolled = false;
  let last = null;
  let same = 0;
  let since = 0;
  let deadline = Date.now() + cfg.landWaitMs;
  let seenAt = Date.now();
  while (ts.isRunning && Date.now() < deadline) {
    const look = nbcLook(ts);
    if (look.busy) {
      seenAt = Date.now();
    } else if (Date.now() - seenAt > cfg.goneMs) {
      break;
    }
    const read = look.dice;
    same = !read
      ? 0
      : last && read[0] === last[0] && read[1] === last[1]
        ? same + 1
        : 1;
    if (same === 1) {
      since = Date.now();
    }
    last = read;
    if (
      read &&
      same >= cfg.stableReads &&
      (rerolled || Date.now() - since >= cfg.settleMs)
    ) {
      const total = read[0] + read[1];
      const reroll = !rerolled && total < cfg.rerollBelow;
      logInfo("skill.nbc.dice", {
        roll: rerolled ? 2 : 1,
        dice: read,
        total,
        reroll,
      });
      if (!rerolled) {
        nbcSaveRoll(ts, read);
      }
      if (!reroll) {
        ts.boardScaleTrend = total >= cfg.rerollBelow ? -1 : 1;
        ts.boardScaleReads = [];
        let gone = 0;
        nbcWaitFor(ts, cfg.clearWaitMs, () => {
          gone = nbcLook(ts).dice ? 0 : gone + 1;
          return gone >= 2;
        });
        return;
      }
      ts.tap({ x: 540, y: PlayAreaTopY + 540 });
      rerolled = true;
      nbcWaitFor(ts, cfg.rethrowWaitMs, () => nbcLook(ts).dice === null);
      last = null;
      same = 0;
      deadline = Date.now() + cfg.landWaitMs;
      seenAt = Date.now();
      continue;
    }
    ts.sleep(cfg.pollMs);
  }
  logWarn("skill.nbc.diceUnread", {
    roll: rerolled ? 2 : 1,
    last,
    gone: Date.now() < deadline,
  });
}
function nbcWatch(ts, img) {
  const green = nbcOogieSeen(img);
  if (!green) {
    return false;
  }
  logInfo("skill.nbc.oogie", { green: +green.toFixed(3) });
  nbcPlayDice(ts);
  return true;
}
registerSkill({
  types: ["nbc_set"],
  bareTapActivates: true,
  scalesBoard: true,
  colorBlur: 15,
  watchScan: nbcWatch,
  beforeActivate: function (ts) {
    const img = ts.playScreenshotSquare();
    try {
      nbcWatch(ts, img);
    } finally {
      releaseImage(img);
    }
  },
  afterActivate: function (ts) {
    skillRandomizeAndWait(ts);
  },
});
var FormalBeastConfig = {
  strip: { x: 50, y: 1468, w: 980, h: 88 },
  darkMax: 60,
  litMin: 140,
  hueLean: 60,
  rimMin: 150,
};
var FormalBeastGauges = {
  beast: [
    { x: 74, y: 1487 },
    { x: 94, y: 1492 },
    { x: 113, y: 1497 },
    { x: 133, y: 1501 },
    { x: 153, y: 1505 },
    { x: 173, y: 1509 },
    { x: 193, y: 1512 },
    { x: 213, y: 1516 },
    { x: 233, y: 1519 },
    { x: 253, y: 1522 },
    { x: 273, y: 1525 },
    { x: 293, y: 1528 },
    { x: 313, y: 1530 },
    { x: 333, y: 1532 },
    { x: 353, y: 1534 },
    { x: 373, y: 1536 },
    { x: 393, y: 1538 },
    { x: 413, y: 1539 },
    { x: 434, y: 1541 },
    { x: 454, y: 1542 },
  ],
  belle: [
    { x: 1006, y: 1487 },
    { x: 986, y: 1492 },
    { x: 967, y: 1497 },
    { x: 947, y: 1501 },
    { x: 927, y: 1505 },
    { x: 907, y: 1509 },
    { x: 887, y: 1512 },
    { x: 867, y: 1516 },
    { x: 847, y: 1519 },
    { x: 827, y: 1522 },
    { x: 807, y: 1525 },
    { x: 787, y: 1528 },
    { x: 767, y: 1530 },
    { x: 747, y: 1532 },
    { x: 727, y: 1534 },
    { x: 707, y: 1536 },
    { x: 687, y: 1538 },
    { x: 667, y: 1539 },
    { x: 646, y: 1541 },
    { x: 626, y: 1542 },
  ],
};
const FormalBeastGaugeStep = 1 / FormalBeastGauges.beast.length;
var FormalBeastRim = [
  { x: 100, y: 1476 },
  { x: 240, y: 1502 },
  { x: 380, y: 1519 },
  { x: 460, y: 1524 },
  { x: 620, y: 1524 },
  { x: 700, y: 1519 },
  { x: 840, y: 1502 },
  { x: 980, y: 1476 },
];
var FormalBeastTsumHues = { minGap: 25, beastHueMin: 60, beastHueMax: 150 };
var FormalBeastPlay = {
  pairFill: 0.6,
  modeMaxChain: 15,
  fillPerTsum: 0.015,
  fillPerTsumMin: 0.004,
  fillPerTsumMax: 0.06,
  fillLearnRate: 0.25,
  headroomMargin: 0.05,
  unreadableHoldMs: 2500,
};
function formalBeastCell(c) {
  const cfg = FormalBeastConfig;
  const brightest = Math.max(c.r, Math.max(c.g, c.b));
  if (brightest <= cfg.darkMax) {
    return 0;
  }
  if (brightest < cfg.litMin) {
    return 3;
  }
  if (c.b - c.r >= cfg.hueLean) {
    return 1;
  }
  if (c.r - c.b >= cfg.hueLean) {
    return 2;
  }
  return 3;
}
function formalBeastFill(cells, own) {
  let lit = 0;
  while (lit < cells.length && cells[lit] === own) {
    lit++;
  }
  const edge = lit < cells.length && cells[lit] === 3 ? 1 : 0;
  for (let i = lit + edge; i < cells.length; i++) {
    if (cells[i] !== 0) {
      return -1;
    }
  }
  return (lit + edge * 0.5) / cells.length;
}
Tsum.prototype.readFormalBeastGauges = function () {
  const cfg = FormalBeastConfig;
  const near = this.toRealXY(cfg.strip.x, cfg.strip.y);
  const far = this.toRealXY(
    cfg.strip.x + cfg.strip.w,
    cfg.strip.y + cfg.strip.h,
  );
  const x = Math.max(0, near.x);
  const y = Math.max(0, near.y);
  const img = getScreenshotModify(x, y, far.x - x, far.y - y, 0, 0, 100);
  try {
    const gauges = FormalBeastGauges;
    const nBeast = gauges.beast.length;
    const nBelle = gauges.belle.length;
    const pts = [];
    const add = (list) => {
      for (let i = 0; i < list.length; i++) {
        const p = this.toRealXYs(list[i]);
        pts.push({ x: p.x - x, y: p.y - y });
      }
    };
    add(gauges.beast);
    add(gauges.belle);
    add(FormalBeastRim);
    const cols = getImageColors(img, pts);
    for (let i = nBeast + nBelle; i < pts.length; i++) {
      const c = cols[i];
      if (Math.max(c.r, Math.max(c.g, c.b)) < cfg.rimMin) {
        return { readable: false, beast: 0, belle: 0 };
      }
    }
    const beastCells = [];
    const belleCells = [];
    for (let i = 0; i < nBeast; i++) {
      beastCells.push(formalBeastCell(cols[i]));
    }
    for (let i = 0; i < nBelle; i++) {
      belleCells.push(formalBeastCell(cols[nBeast + i]));
    }
    const beast = formalBeastFill(beastCells, 1);
    const belle = formalBeastFill(belleCells, 2);
    if (beast < 0 || belle < 0) {
      return { readable: false, beast: 0, belle: 0 };
    }
    return { readable: true, beast, belle };
  } finally {
    releaseImage(img);
  }
};
function formalBeastColors(ts) {
  const clusters = ts.boardClusters;
  if (clusters.length < 2) {
    return null;
  }
  const hues = FormalBeastTsumHues;
  if (Math.abs(clusters[0].b - clusters[1].b) < hues.minGap) {
    return null;
  }
  const beast = clusters[0].b > clusters[1].b ? 0 : 1;
  const beastHue = clusters[beast].b;
  if (beastHue < hues.beastHueMin || beastHue > hues.beastHueMax) {
    return null;
  }
  return { beast, belle: 1 - beast };
}
var gFormalBeast = {
  active: false,
  since: 0,
  beast: 0,
  belle: 0,
  cleanAt: 0,
  fillPerTsum: FormalBeastPlay.fillPerTsum,
  lastBeast: -1,
  lastBelle: -1,
  lastBeastTsums: 0,
  lastBelleTsums: 0,
  forget: function () {
    this.lastBeast = -1;
    this.lastBelle = -1;
    this.lastBeastTsums = 0;
    this.lastBelleTsums = 0;
  },
  expect: function (ts, paths, beastIdx, belleIdx) {
    const n = Math.min(paths.length, skillMaxChainsPerScan(ts));
    let beastTsums = 0;
    let belleTsums = 0;
    for (let i = 0; i < n; i++) {
      const path = paths[i];
      if (path.tsumIdx === beastIdx) {
        beastTsums += path.length;
      } else if (path.tsumIdx === belleIdx) {
        belleTsums += path.length;
      }
    }
    this.lastBeast = this.beast;
    this.lastBelle = this.belle;
    this.lastBeastTsums = beastTsums;
    this.lastBelleTsums = belleTsums;
  },
  learn: function (beast, belle) {
    if (
      this.lastBeast < 0 ||
      beast < this.lastBeast ||
      belle < this.lastBelle
    ) {
      return;
    }
    this.absorb(beast - this.lastBeast, this.lastBeastTsums);
    this.absorb(belle - this.lastBelle, this.lastBelleTsums);
  },
  absorb: function (delta, tsums) {
    const play = FormalBeastPlay;
    if (tsums <= 0 || delta < FormalBeastGaugeStep - 1e-9) {
      return;
    }
    const rate = delta / tsums;
    if (rate < play.fillPerTsumMin || rate > play.fillPerTsumMax) {
      return;
    }
    this.fillPerTsum += (rate - this.fillPerTsum) * play.fillLearnRate;
  },
  observe: function (ts) {
    const now = Date.now();
    const reading = ts.readFormalBeastGauges();
    if (reading.readable) {
      this.cleanAt = now;
      this.learn(reading.beast, reading.belle);
      this.beast = reading.beast;
      this.belle = reading.belle;
      if (!this.active) {
        this.active = true;
        this.since = now;
        ts.setMyTsumPriority(false);
        logInfo("skill.formalBeast.modeStart");
      }
      return;
    }
    this.forget();
    if (!this.active) {
      return;
    }
    if (now - this.cleanAt < FormalBeastPlay.unreadableHoldMs) {
      return;
    }
    this.active = false;
    this.beast = 0;
    this.belle = 0;
    ts.setMyTsumPriority(true);
    logInfo("skill.formalBeast.modeEnd", {
      lastedSec: this.since === 0 ? 0 : +((now - this.since) / 1e3).toFixed(1),
    });
    this.since = now;
  },
};
const FormalBeastMinChain = 3;
function formalBeastPrefix(path, n) {
  const cut = path.slice(0, n);
  cut.tsumIdx = path.tsumIdx;
  cut.startY = path.startY;
  return cut;
}
function formalBeastThrottle(paths, leadIdx, leadFill, counts) {
  const play = FormalBeastPlay;
  const headroom = 1 - leadFill - play.headroomMargin;
  let budget =
    headroom > 0 ? Math.floor(headroom / gFormalBeast.fillPerTsum) : 0;
  const wanted = [];
  const trimmed = [];
  const spare = [];
  for (let i = 0; i < paths.length; i++) {
    const path = paths[i];
    if (path.tsumIdx !== leadIdx) {
      wanted.push(path);
      continue;
    }
    const room = Math.min(path.length, budget);
    if (room < FormalBeastMinChain) {
      spare.push(path);
      continue;
    }
    budget -= room;
    if (room < path.length) {
      counts.cutTsums += path.length - room;
      trimmed.push(formalBeastPrefix(path, room));
    } else {
      trimmed.push(path);
    }
  }
  counts.trimmed = trimmed.length;
  counts.spare = spare.length;
  return wanted.concat(trimmed, spare);
}
function formalBeastOrderPaths(ts, paths, _board) {
  gFormalBeast.observe(ts);
  const colors = gFormalBeast.active ? formalBeastColors(ts) : null;
  if (colors === null || paths.length === 0) {
    gFormalBeast.forget();
    return paths;
  }
  const play = FormalBeastPlay;
  const beastLeads = gFormalBeast.beast >= gFormalBeast.belle;
  const leadFill = beastLeads ? gFormalBeast.beast : gFormalBeast.belle;
  const trailFill = beastLeads ? gFormalBeast.belle : gFormalBeast.beast;
  let batch = paths;
  if (trailFill < play.pairFill) {
    const counts = { trimmed: 0, cutTsums: 0, spare: 0 };
    batch = formalBeastThrottle(
      paths,
      beastLeads ? colors.beast : colors.belle,
      leadFill,
      counts,
    );
    if (counts.cutTsums > 0 || counts.spare > 0) {
      logDebug("skill.formalBeast.steer", {
        beast: gFormalBeast.beast,
        belle: gFormalBeast.belle,
        trailing: beastLeads ? "belle" : "beast",
        preferred: batch.length - counts.trimmed - counts.spare,
        trimmed: counts.trimmed,
        cutTsums: counts.cutTsums,
        spare: counts.spare,
        fillPerTsum: +gFormalBeast.fillPerTsum.toFixed(4),
      });
    }
  }
  gFormalBeast.expect(ts, batch, colors.beast, colors.belle);
  return batch;
}
registerSkill({
  types: ["beastda"],
  bareTapActivates: true,
  chainLimits: function () {
    return gFormalBeast.active
      ? { maxChain: FormalBeastPlay.modeMaxChain }
      : {};
  },
  orderPaths: formalBeastOrderPaths,
  afterActivate: function (ts) {
    skillRandomizeAndWait(ts);
  },
});
var TiaraLayouts = {
  2: [
    { x: 292, y: 973 },
    { x: 781, y: 1059 },
  ],
  3: [
    { x: 781, y: 829 },
    { x: 666, y: 1275 },
    { x: 306, y: 987 },
  ],
  4: [
    { x: 292, y: 1232 },
    { x: 263, y: 829 },
    { x: 796, y: 757 },
    { x: 796, y: 1117 },
  ],
  5: [
    { x: 234, y: 1117 },
    { x: 882, y: 1102 },
    { x: 292, y: 771 },
    { x: 839, y: 742 },
    { x: 551, y: 1304 },
  ],
  6: [
    { x: 752, y: 757 },
    { x: 378, y: 728 },
    { x: 176, y: 973 },
    { x: 896, y: 1001 },
    { x: 349, y: 1232 },
    { x: 680, y: 1261 },
  ],
};
var TiaraSlotSide = { 2: 300, 3: 295, 4: 280, 5: 265, 6: 260 };
var TiaraMinnieConfig = {
  captureSize: 420,
  captureBlur: 7,
  bubbleX: 252,
  bubbleY: 872,
  bubbleSide: 240,
  cloudBox: { x0: 60, y0: 690, x1: 450, y1: 1050 },
  cloudSatMax: 70,
  cloudValMin: 180,
  cloudStep: 24,
  cloudMinFrac: 0.25,
  cloudCaptureSize: 120,
  grid: 12,
  satMin: 70,
  valMin: 170,
  cellSpread: 0.3,
  confidenceFloor: 0.42,
  marginFloor: 0.12,
  decisiveScore: 0.6,
  decisiveMargin: 0.25,
  decisiveAfterMs: 350,
  coverageFloor: 0.25,
  settleWaitMs: 320,
  settleMinMs: 60,
  settlePollMs: 30,
  settleCapture: 64,
  settleGrid: 16,
  settleMaxDiff: 0.03,
  settleQuietScans: 2,
  dreamLeadMs: 1500,
  dreamWaitMs: 3e3,
  dreamSettleMs: 250,
  dreamMaxReads: 3,
  dreamCloudFull: 0.42,
  dreamMinCells: 10,
  choiceLeadMs: 400,
  choiceWaitMs: 6e3,
  pollMs: 100,
  matchPollMs: 100,
  confirmGapMs: 150,
  agreeScans: 2,
  pickTaps: 2,
  pickTapDuring: 60,
  pickTapGapMs: 50,
};
var TiaraHueNames = [
  { to: 8, name: "red" },
  { to: 20, name: "orange" },
  { to: 32, name: "yellow" },
  { to: 44, name: "lime" },
  { to: 75, name: "green" },
  { to: 95, name: "teal" },
  { to: 125, name: "blue" },
  { to: 145, name: "purple" },
  { to: 162, name: "pink" },
  { to: 180, name: "pink/red" },
];
function tiaraHueName(h) {
  for (let i = 0; i < TiaraHueNames.length; i++) {
    if (h < TiaraHueNames[i].to) {
      return TiaraHueNames[i].name;
    }
  }
  return "?";
}
function tiaraDescribe(t, grid) {
  const cells = grid * grid;
  const counts = {};
  const names = [];
  let masked = 0;
  for (let i = 0; i < cells; i++) {
    const k = i * 5;
    if (t[k + 4] <= 0) {
      continue;
    }
    masked++;
    let h = (Math.atan2(t[k + 1], t[k]) * 90) / Math.PI;
    if (h < 0) {
      h += 180;
    }
    const name = tiaraHueName(h);
    if (counts[name] === undefined) {
      counts[name] = 0;
      names.push(name);
    }
    counts[name]++;
  }
  if (masked === 0) {
    return "nothing (0/" + cells + " cells)";
  }
  names.sort(function (a, b) {
    return counts[b] - counts[a];
  });
  let out = "";
  for (let i = 0; i < names.length && i < 2; i++) {
    if (counts[names[i]] * 8 < masked) {
      break;
    }
    out +=
      (out === "" ? "" : " + ") +
      names[i] +
      " " +
      Math.round((counts[names[i]] * 100) / masked) +
      "%";
  }
  return out + " (" + masked + "/" + cells + " cells)";
}
var TiaraHueCos = [];
var TiaraHueSin = [];
(function () {
  for (let h = 0; h < 256; h++) {
    TiaraHueCos.push(Math.cos((h * Math.PI) / 90));
    TiaraHueSin.push(Math.sin((h * Math.PI) / 90));
  }
})();
function tiaraCompileTemplate(t, grid) {
  const idx = [],
    hx = [],
    hy = [],
    sat = [],
    val = [];
  const cells = grid * grid;
  for (let i = 0; i < cells; i++) {
    const k = i * 5;
    if (t[k + 4] <= 0) {
      continue;
    }
    idx.push(i);
    hx.push(t[k]);
    hy.push(t[k + 1]);
    sat.push(t[k + 2]);
    val.push(t[k + 3]);
  }
  return { idx, hx, hy, sat, val, n: idx.length };
}
var TiaraSignaturePoints = null;
function tiaraSignaturePoints() {
  if (TiaraSignaturePoints != null) {
    return TiaraSignaturePoints;
  }
  const cfg = TiaraMinnieConfig;
  const step = cfg.settleCapture / cfg.settleGrid;
  const pts = [];
  for (let gy = 0; gy < cfg.settleGrid; gy++) {
    for (let gx = 0; gx < cfg.settleGrid; gx++) {
      pts.push({
        x: Math.floor((gx + 0.5) * step),
        y: Math.floor((gy + 0.5) * step),
      });
    }
  }
  TiaraSignaturePoints = pts;
  return pts;
}
Tsum.prototype.tiaraBoardSignature = function () {
  const cfg = TiaraMinnieConfig;
  const n = cfg.settleCapture;
  const img = getScreenshotModify(
    this.playOffsetX,
    this.playOffsetY,
    this.playWidth,
    this.playHeight,
    n,
    n,
    100,
  );
  const out = [];
  try {
    const cols = getImageColors(img, tiaraSignaturePoints());
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i];
      out.push((c.r + c.g + c.b) / 3);
    }
  } finally {
    releaseImage(img);
  }
  return out;
};
function tiaraSignatureDiff(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    d += Math.abs(a[i] - b[i]);
  }
  return d / a.length / 255;
}
Tsum.prototype.tiaraWaitForSettledBoard = function () {
  const cfg = TiaraMinnieConfig;
  const start = Date.now();
  const deadline = start + cfg.settleWaitMs;
  let prev = this.tiaraBoardSignature();
  let quiet = 0;
  let diff = 1;
  while (Date.now() < deadline) {
    this.sleep(cfg.settlePollMs);
    const now = this.tiaraBoardSignature();
    diff = tiaraSignatureDiff(prev, now);
    prev = now;
    quiet = diff <= cfg.settleMaxDiff ? quiet + 1 : 0;
    if (
      quiet >= cfg.settleQuietScans &&
      Date.now() - start >= cfg.settleMinMs
    ) {
      logDebug("skill.tiara.settled", {
        durationMs: Date.now() - start,
        diff: +diff.toFixed(3),
      });
      return true;
    }
  }
  logInfo("skill.tiara.busy", {
    diff: +diff.toFixed(3),
    maxDiff: cfg.settleMaxDiff,
  });
  return false;
};
Tsum.prototype.tiaraCapture = function () {
  const cfg = TiaraMinnieConfig;
  const img = getScreenshotModify(
    this.playOffsetX,
    this.playOffsetY,
    this.playWidth,
    this.playHeight,
    cfg.captureSize,
    cfg.captureSize,
    100,
  );
  try {
    smooth(img, 1, cfg.captureBlur);
    convertColor(img, 40);
  } catch (e) {
    releaseImage(img);
    throw e;
  }
  return img;
};
function tiaraCellPixels(lcx, lcy, side) {
  const cfg = TiaraMinnieConfig;
  const g = cfg.grid;
  const scale = cfg.captureSize / 1080;
  const step = side / g;
  const left = lcx - side / 2;
  const top = lcy - side / 2;
  const px = [],
    py = [];
  const pts = [];
  for (let cy = 0; cy < g; cy++) {
    for (let cx = 0; cx < g; cx++) {
      const x = Math.round((left + (cx + 0.5) * step) * scale);
      const y = Math.round((top + (cy + 0.5) * step - PlayAreaTopY) * scale);
      const inside =
        x >= 0 && y >= 0 && x < cfg.captureSize && y < cfg.captureSize;
      px.push(inside ? x : -1);
      py.push(inside ? y : -1);
      pts.push({ x: inside ? x : -1, y: inside ? y : -1 });
    }
  }
  return { px, py, pts };
}
var TiaraBubbleCells = null;
function tiaraBubbleCells() {
  if (TiaraBubbleCells == null) {
    const cfg = TiaraMinnieConfig;
    TiaraBubbleCells = tiaraCellPixels(
      cfg.bubbleX,
      cfg.bubbleY,
      cfg.bubbleSide,
    );
  }
  return TiaraBubbleCells;
}
Tsum.prototype.tiaraSample = function (img, cells) {
  const cfg = TiaraMinnieConfig;
  const n = cfg.grid * cfg.grid;
  const cols = getImageColors(img, cells.pts);
  const out = [];
  for (let i = 0; i < n; i++) {
    const col = cols[i];
    const h = col.b,
      s = col.g,
      v = col.r;
    out.push((s * TiaraHueCos[h]) / 255);
    out.push((s * TiaraHueSin[h]) / 255);
    out.push(s / 255);
    out.push(v / 255);
    out.push(s >= cfg.satMin && v >= cfg.valMin ? 1 : 0);
  }
  return out;
};
Tsum.prototype.tiaraCloudCapture = function () {
  const n = TiaraMinnieConfig.cloudCaptureSize;
  return getScreenshotModify(
    this.playOffsetX,
    this.playOffsetY,
    this.playWidth,
    this.playHeight,
    n,
    n,
    100,
  );
};
var TiaraCloudPoints = null;
function tiaraCloudPoints() {
  if (TiaraCloudPoints != null) {
    return TiaraCloudPoints;
  }
  const cfg = TiaraMinnieConfig;
  const box = cfg.cloudBox;
  const size = cfg.cloudCaptureSize;
  const scale = size / 1080;
  const half = cfg.bubbleSide / 2;
  const ex0 = cfg.bubbleX - half,
    ex1 = cfg.bubbleX + half;
  const ey0 = cfg.bubbleY - half,
    ey1 = cfg.bubbleY + half;
  const pts = [];
  for (let ly = box.y0; ly <= box.y1; ly += cfg.cloudStep) {
    for (let lx = box.x0; lx <= box.x1; lx += cfg.cloudStep) {
      if (lx >= ex0 && lx <= ex1 && ly >= ey0 && ly <= ey1) {
        continue;
      }
      const px = Math.round(lx * scale);
      const py = Math.round((ly - PlayAreaTopY) * scale);
      if (px < 0 || py < 0 || px >= size || py >= size) {
        continue;
      }
      pts.push({ x: px, y: py });
    }
  }
  TiaraCloudPoints = { pts, n: pts.length };
  return TiaraCloudPoints;
}
Tsum.prototype.tiaraCloudFrac = function (img) {
  const cfg = TiaraMinnieConfig;
  const pts = tiaraCloudPoints();
  if (pts.n === 0) {
    return 0;
  }
  const cols = getImageColors(img, pts.pts);
  let hit = 0;
  for (let i = 0; i < pts.n; i++) {
    const col = cols[i];
    const mx =
      col.r > col.g
        ? col.r > col.b
          ? col.r
          : col.b
        : col.g > col.b
          ? col.g
          : col.b;
    if (mx < cfg.cloudValMin) {
      continue;
    }
    const mn =
      col.r < col.g
        ? col.r < col.b
          ? col.r
          : col.b
        : col.g < col.b
          ? col.g
          : col.b;
    if (Math.round((255 * (mx - mn)) / mx) <= cfg.cloudSatMax) {
      hit++;
    }
  }
  return hit / pts.n;
};
var TiaraFullPoints = null;
function tiaraFullPoints() {
  if (TiaraFullPoints != null) {
    return TiaraFullPoints;
  }
  const cfg = TiaraMinnieConfig;
  const box = cfg.cloudBox;
  const scale = cfg.captureSize / 1080;
  const half = cfg.bubbleSide / 2;
  const ex0 = cfg.bubbleX - half,
    ex1 = cfg.bubbleX + half;
  const ey0 = cfg.bubbleY - half,
    ey1 = cfg.bubbleY + half;
  const pts = [];
  for (let ly = box.y0; ly <= box.y1; ly += cfg.cloudStep) {
    for (let lx = box.x0; lx <= box.x1; lx += cfg.cloudStep) {
      if (lx >= ex0 && lx <= ex1 && ly >= ey0 && ly <= ey1) {
        continue;
      }
      const px = Math.round(lx * scale);
      const py = Math.round((ly - PlayAreaTopY) * scale);
      if (px < 0 || py < 0 || px >= cfg.captureSize || py >= cfg.captureSize) {
        continue;
      }
      pts.push({ x: px, y: py });
    }
  }
  TiaraFullPoints = pts;
  return pts;
}
Tsum.prototype.tiaraBubbleOpenFrac = function (img) {
  const cfg = TiaraMinnieConfig;
  const pts = tiaraFullPoints();
  if (pts.length === 0) {
    return 0;
  }
  const cols = getImageColors(img, pts);
  let hit = 0;
  for (let i = 0; i < cols.length; i++) {
    if (cols[i].r >= cfg.cloudValMin && cols[i].g <= cfg.cloudSatMax) {
      hit++;
    }
  }
  return hit / pts.length;
};
var TiaraCandidates = null;
function tiaraCandidates() {
  if (TiaraCandidates != null) {
    return TiaraCandidates;
  }
  const out = [];
  for (let n = 2; n <= 6; n++) {
    const slots = TiaraLayouts[n];
    const side = TiaraSlotSide[n];
    for (let i = 0; i < slots.length; i++) {
      const cells = tiaraCellPixels(slots[i].x, slots[i].y, side);
      out.push({
        x: slots[i].x,
        y: slots[i].y,
        count: n,
        px: cells.px,
        py: cells.py,
      });
    }
  }
  TiaraCandidates = out;
  return out;
}
function tiaraCompileScan(tpl) {
  const cands = tiaraCandidates();
  const points = [];
  const starts = [];
  for (let c = 0; c < cands.length; c++) {
    starts.push(points.length);
    const cand = cands[c];
    for (let j = 0; j < tpl.n; j++) {
      const i = tpl.idx[j];
      const px = cand.px[i];
      points.push(px >= 0 ? { x: px, y: cand.py[i] } : { x: -1, y: -1 });
    }
  }
  return { points, starts, tpl };
}
Tsum.prototype.tiaraScoreCandidate = function (cols, base, tpl) {
  const cfg = TiaraMinnieConfig;
  const spread = cfg.cellSpread;
  if (tpl.n <= 0) {
    return { score: 0, coverage: 0 };
  }
  let d = 0,
    lit = 0;
  for (let j = 0; j < tpl.n; j++) {
    const col = cols[base + j];
    const cs = col.g / 255;
    const cv = col.r / 255;
    const chx = cs * TiaraHueCos[col.b];
    const chy = cs * TiaraHueSin[col.b];
    if (col.g >= cfg.satMin && col.r >= cfg.valMin) {
      lit++;
    }
    let cell =
      (Math.abs(tpl.hx[j] - chx) +
        Math.abs(tpl.hy[j] - chy) +
        Math.abs(tpl.sat[j] - cs) +
        Math.abs(tpl.val[j] - cv)) /
      4 /
      spread;
    if (cell > 1) {
      cell = 1;
    }
    d += cell;
  }
  return { score: 1 - d / tpl.n, coverage: lit / tpl.n };
};
Tsum.prototype.tiaraBestMatch = function (img, scan) {
  const cands = tiaraCandidates();
  const n = cands.length;
  const tpl = scan.tpl;
  const cols = getImageColors(img, scan.points);
  const scores = [],
    covers = [];
  let bi = 0;
  for (let i = 0; i < n; i++) {
    const r = this.tiaraScoreCandidate(cols, scan.starts[i], tpl);
    scores.push(r.score);
    covers.push(r.coverage);
    if (scores[i] > scores[bi]) {
      bi = i;
    }
  }
  const best = cands[bi];
  let rival = -1;
  for (let i = 0; i < n; i++) {
    const dx = cands[i].x - best.x,
      dy = cands[i].y - best.y;
    if (dx * dx + dy * dy < 100 * 100) {
      continue;
    }
    if (rival < 0 || scores[i] > scores[rival]) {
      rival = i;
    }
  }
  return {
    x: best.x,
    y: best.y,
    count: best.count,
    score: scores[bi],
    coverage: covers[bi],
    margin: rival < 0 ? scores[bi] : scores[bi] - scores[rival],
  };
};
function tiaraMaskCount(t, grid) {
  let n = 0;
  for (let i = 0; i < grid * grid; i++) {
    if (t[i * 5 + 4] > 0) {
      n++;
    }
  }
  return n;
}
Tsum.prototype.tiaraWaitForDream = function (timeoutMs) {
  const cfg = TiaraMinnieConfig;
  const deadline = Date.now() + timeoutMs;
  let seen = false;
  while (Date.now() < deadline) {
    const img = this.tiaraCloudCapture();
    try {
      seen = this.tiaraCloudFrac(img) >= cfg.cloudMinFrac;
    } finally {
      releaseImage(img);
    }
    if (seen) {
      break;
    }
    this.sleep(cfg.pollMs);
  }
  if (!seen) {
    logInfo("skill.tiara.noDream");
    return null;
  }
  const read = function (ts) {
    const img = ts.tiaraCapture();
    try {
      return {
        cells: ts.tiaraSample(img, tiaraBubbleCells()),
        open: ts.tiaraBubbleOpenFrac(img) >= cfg.dreamCloudFull,
      };
    } finally {
      releaseImage(img);
    }
  };
  const sighted = Date.now();
  let started = Date.now();
  let look = read(this);
  let readCost = Date.now() - started;
  let best = look.cells;
  let bestOpen = look.open;
  let bestCells = tiaraMaskCount(best, cfg.grid);
  let reads = 1;
  const seenLooks = [(bestOpen ? "" : "~") + bestCells];
  while (reads < cfg.dreamMaxReads) {
    const left = cfg.dreamSettleMs - (Date.now() - sighted);
    if (left <= 0) {
      if (reads >= 2 && bestOpen) {
        break;
      }
    } else {
      if (reads >= 2 && bestOpen && left < readCost) {
        break;
      }
      this.sleep(Math.floor(left / (cfg.dreamMaxReads - reads)));
    }
    started = Date.now();
    look = read(this);
    readCost = Date.now() - started;
    const cells = tiaraMaskCount(look.cells, cfg.grid);
    reads++;
    seenLooks.push((look.open ? "" : "~") + cells);
    if (
      (look.open && !bestOpen) ||
      (look.open === bestOpen && cells > bestCells)
    ) {
      best = look.cells;
      bestCells = cells;
      bestOpen = look.open;
    }
  }
  logDebug("skill.tiara.bubbleRead", {
    looks: reads,
    seenLooks,
    durationMs: Date.now() - sighted,
    keptCells: bestCells,
    open: bestOpen,
    readCostMs: readCost,
  });
  if (bestCells < cfg.dreamMinCells) {
    logInfo("skill.tiara.dimDream", {
      cells: bestCells,
      minCells: cfg.dreamMinCells,
    });
    return null;
  }
  return best;
};
Tsum.prototype.tiaraPick = function (scan) {
  const cfg = TiaraMinnieConfig;
  const tpl = scan.tpl;
  const deadline = Date.now() + cfg.choiceWaitMs;
  if (tpl.n <= 0) {
    return null;
  }
  while (Date.now() < deadline) {
    const img = this.tiaraCloudCapture();
    let gone;
    try {
      gone = this.tiaraCloudFrac(img) < cfg.cloudMinFrac;
    } finally {
      releaseImage(img);
    }
    if (gone) {
      break;
    }
    this.sleep(cfg.pollMs);
  }
  this.sleep(cfg.choiceLeadMs);
  let cand = null;
  let candAt = 0;
  let readableAt = 0;
  let scans = 0;
  let scanCost = 0;
  while (Date.now() < deadline) {
    const scanStart = Date.now();
    const img = this.tiaraCapture();
    let m;
    try {
      m = this.tiaraBestMatch(img, scan);
    } finally {
      releaseImage(img);
    }
    scans++;
    scanCost = Date.now() - scanStart;
    const now = Date.now();
    if (
      m.coverage >= cfg.coverageFloor &&
      m.score >= cfg.confidenceFloor &&
      m.margin >= cfg.marginFloor
    ) {
      if (readableAt === 0) {
        readableAt = now;
      }
      const sameAsCand = cand != null && cand.x === m.x && cand.y === m.y;
      const confirmed = sameAsCand && now - candAt >= cfg.confirmGapMs;
      const lastChance =
        m.score >= cfg.decisiveScore &&
        m.margin >= cfg.decisiveMargin &&
        now - readableAt >= cfg.decisiveAfterMs;
      if (confirmed || lastChance) {
        for (let i = 0; i < cfg.pickTaps; i++) {
          this.tap({ x: m.x, y: m.y }, cfg.pickTapDuring);
          if (i + 1 < cfg.pickTaps) {
            this.sleep(cfg.pickTapGapMs);
          }
        }
        m.scans = scans;
        m.scanCost = scanCost;
        m.readableMs = now - readableAt;
        m.confirmed = confirmed;
        return m;
      }
      if (!sameAsCand) {
        cand = m;
        candAt = now;
      }
    } else {
      cand = null;
      logDebug("skill.tiara.waiting", {
        score: +m.score.toFixed(2),
        margin: +m.margin.toFixed(2),
        coverage: +m.coverage.toFixed(2),
        x: m.x,
        y: m.y,
        scanCostMs: scanCost,
      });
    }
    this.sleep(cfg.matchPollMs);
  }
  logInfo("skill.tiara.unsure", {
    scans,
    scanCostMs: scanCost,
    everReadable: readableAt !== 0,
    readableMs: readableAt === 0 ? undefined : Date.now() - readableAt,
  });
  return null;
};
Tsum.prototype.useTiaraMinniePlusSkill = function () {
  const cfg = TiaraMinnieConfig;
  const started = Date.now();
  this.sleep(cfg.dreamLeadMs);
  const armed = Date.now();
  const template = this.tiaraWaitForDream(cfg.dreamWaitMs);
  if (template == null) {
    return 0;
  }
  logInfo("skill.tiara.dream", {
    present: tiaraDescribe(template, cfg.grid),
    afterMs: Date.now() - armed,
  });
  const pick = this.tiaraPick(
    tiaraCompileScan(tiaraCompileTemplate(template, cfg.grid)),
  );
  if (pick == null) {
    return 0;
  }
  logInfo("skill.tiara.picked", {
    x: pick.x,
    y: pick.y,
    score: +pick.score.toFixed(2),
    margin: +pick.margin.toFixed(2),
    coverage: +pick.coverage.toFixed(2),
    layout: pick.count,
    confirmed: pick.confirmed,
    scans: pick.scans,
    scanCostMs: pick.scanCost,
    readableMs: pick.readableMs,
    totalMs: Date.now() - started,
  });
  return 1;
};
registerSkill({
  types: ["minnie12thplus"],
  sweepsBubbles: false,
  afterActivate: function (ts) {
    ts.useTiaraMinniePlusSkill();
    return false;
  },
});
var CoronationElsaConfig = {
  durationMs: [5300, 6300, 7300, 8300, 9300, 10300],
  leadInMs: 1800,
  overlapBandPx: 18,
  overlapClearPx: 25,
  salvos: 2,
  salvoChains: 4,
  salvoMaxChain: 5,
  salvoMaxIced: 4,
  salvoMinLeftMs: 1500,
  iceFormMs: 275,
  burstTailMs: 800,
  rowTolerance: 14,
  rowMaxChain: 5,
  rowSpan: 3,
  maxHops: [34, 44],
  dragClearance: 13,
  ice: {
    hueMin: 88,
    hueMax: 165,
    satMin: 25,
    satMax: 150,
    valMin: 175,
    paleSatMax: 25,
    paleValMin: 235,
    paleHueMin: 90,
    paleHueMax: 175,
    paleContrastMax: 35,
    sureValMin: 235,
    sureValMargin: 5,
  },
  iceAlikeMatch: { hue: 12, sat: 15, val: 40, valUp: 5 },
  iceAlikeMinTsums: 4,
  iceAlikeMinScans: 5,
  kind: {
    on: true,
    ms: 80,
    grid: 3,
    step: 2,
    dropMax: 25,
    grabMs: 10,
    moveMs: 10,
    releaseMs: 10,
  },
  burstTaps: 3,
  burstTapDuring: 10,
  bubbleSettleMs: 200,
  bubblePopRounds: 3,
  bubbleIceGap: 0.6,
  settledFraction: 0.75,
  settleRetryMs: 250,
  settleMaxWaits: 5,
  postBurstSettleMs: 250,
  postBurstSettlePerTsumMs: 6,
  postBurstSettleMaxMs: 900,
  rescanIdleMs: 300,
  refreezeStarvedLooks: 2,
  refreezeMinIced: 8,
  refreezeMinWindowLeftMs: 600,
  hiddenIceFraction: 0.8,
  hiddenIceFreeMax: 15,
  chainFreezeMin: 2,
  leftoverBurstMin: 8,
  chainStayPx: 8,
  chainStaysMin: 2,
  roundCheckMs: 1e3,
  dimValueMax: 100,
  dimMinTsums: 10,
};
function elsaRoundOver() {
  return isRoundOverPage(gPages.detect(1, 0, inRoundPages()));
}
var elsaIceAlikes = [];
var elsaIceAlikeRound = "";
var elsaWindowRound = "";
function elsaIceAlikeMatch(c) {
  const m = CoronationElsaConfig.iceAlikeMatch;
  for (let i = 0; i < elsaIceAlikes.length; i++) {
    const a = elsaIceAlikes[i];
    if (
      c.b >= a.lo.b - m.hue &&
      c.b <= a.hi.b + m.hue &&
      c.g >= a.lo.g - m.sat &&
      c.g <= a.hi.g + m.sat &&
      c.r >= a.lo.r - m.val &&
      c.r <= a.hi.r + m.valUp
    ) {
      return a;
    }
  }
  return null;
}
function elsaIceAlike(c) {
  const a = elsaIceAlikeMatch(c);
  return a !== null && a.seen >= CoronationElsaConfig.iceAlikeMinScans
    ? a
    : null;
}
function elsaSureVal(a) {
  const box = CoronationElsaConfig.ice;
  return Math.max(box.sureValMin, a.brightest + box.sureValMargin);
}
function elsaNoteIceAlikes(ts, board) {
  if (elsaIceAlikeRound !== logRoundKey()) {
    elsaIceAlikes = [];
    elsaIceAlikeRound = logRoundKey();
  }
  if (elsaWindowRound === logRoundKey()) {
    return;
  }
  const cfg = CoronationElsaConfig;
  const clusters = ts.boardClusters;
  const sizes = ts.boardClusterSizes;
  const icy = [];
  const bright = [];
  for (let i = 0; i < clusters.length; i++) {
    icy.push(0);
    bright.push(0);
  }
  const none = [];
  for (let i = 0; i < board.length; i++) {
    const p = board[i];
    const idx = +p.tsumIdx;
    if (idx < icy.length && elsaPointIsIce(p, none)) {
      icy[idx]++;
      if (p.local !== undefined && p.local.r > bright[idx]) {
        bright[idx] = p.local.r;
      }
    }
  }
  for (let i = 0; i < clusters.length; i++) {
    const c = clusters[i];
    if (icy[i] < cfg.iceAlikeMinTsums) {
      continue;
    }
    const known = elsaIceAlikeMatch(c);
    if (known !== null) {
      known.seen++;
      if (bright[i] > known.brightest) {
        known.brightest = bright[i];
      }
      known.lo = {
        b: Math.min(known.lo.b, c.b),
        g: Math.min(known.lo.g, c.g),
        r: Math.min(known.lo.r, c.r),
      };
      known.hi = {
        b: Math.max(known.hi.b, c.b),
        g: Math.max(known.hi.g, c.g),
        r: Math.max(known.hi.r, c.r),
      };
      if (known.seen === cfg.iceAlikeMinScans) {
        logDebug("skill.elsa.iceAlike", {
          hue: [known.lo.b, known.hi.b],
          sat: [known.lo.g, known.hi.g],
          val: [known.lo.r, known.hi.r],
          tsums: sizes[i],
          brightest: known.brightest,
        });
      }
    } else {
      elsaIceAlikes.push({
        lo: { b: c.b, g: c.g, r: c.r },
        hi: { b: c.b, g: c.g, r: c.r },
        seen: 1,
        brightest: bright[i],
      });
    }
  }
}
function elsaPointIsIce(p, alike) {
  const c = p.local;
  if (c === undefined) {
    return false;
  }
  const box = CoronationElsaConfig.ice;
  const a = alike[+p.tsumIdx] || null;
  if (
    c.r >= box.valMin &&
    c.b >= box.hueMin &&
    c.b <= box.hueMax &&
    c.g >= box.satMin &&
    c.g <= box.satMax
  ) {
    return a === null || c.r >= elsaSureVal(a);
  }
  if (a !== null) {
    return false;
  }
  const contrast = p.contrast === undefined ? 0 : p.contrast;
  return (
    c.r >= box.paleValMin &&
    c.g <= box.paleSatMax &&
    c.b >= box.paleHueMin &&
    c.b <= box.paleHueMax &&
    contrast < box.paleContrastMax
  );
}
function elsaIceAlikeClusters(ts) {
  const clusters = ts.boardClusters;
  const alike = [];
  for (let i = 0; i < clusters.length; i++) {
    alike.push(elsaIceAlike(clusters[i]));
  }
  return alike;
}
function elsaSplitIce(ts, board) {
  const alike = elsaIceAlikeClusters(ts);
  const free = [];
  const iced = [];
  for (let i = 0; i < board.length; i++) {
    if (elsaPointIsIce(board[i], alike)) {
      iced.push(board[i]);
    } else {
      free.push(board[i]);
    }
  }
  return { free, iced };
}
function elsaLiveChains(paths, iced) {
  const out = [];
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i];
    let live = true;
    for (let j = 0; j < p.length && live; j++) {
      live = iced.indexOf(p[j]) < 0;
    }
    if (live) {
      out.push(p);
    }
  }
  return out;
}
function elsaPathIsClear(path, obstacles, clearance) {
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i];
    const dx = b.x - a.x,
      dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    for (let j = 0; j < obstacles.length; j++) {
      const p = obstacles[j];
      const keep = clearance + (p.pad || 0);
      let t = lenSq > 0 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = a.x + t * dx - p.x,
        ey = a.y + t * dy - p.y;
      if (ex * ex + ey * ey <= keep * keep) {
        return false;
      }
    }
  }
  return true;
}
function elsaRows(free) {
  const tol = CoronationElsaConfig.rowTolerance;
  const sorted = free.slice().sort(function (a, b) {
    return b.y - a.y;
  });
  const rows = [];
  const taken = [];
  for (let i = 0; i < sorted.length; i++) {
    taken.push(false);
  }
  for (let i = 0; i < sorted.length; i++) {
    if (taken[i]) {
      continue;
    }
    const row = [sorted[i]];
    taken[i] = true;
    for (let j = i + 1; j < sorted.length; j++) {
      if (!taken[j] && sorted[i].y - sorted[j].y <= tol) {
        row.push(sorted[j]);
        taken[j] = true;
      }
    }
    rows.push(row);
  }
  return rows;
}
function elsaSlant(path) {
  const a = path[0],
    b = path[path.length - 1];
  return Math.abs(b.y - a.y) / Math.max(Math.abs(b.x - a.x), 1);
}
function elsaStripChains(strip, maxHop, maxLen, from) {
  const out = [];
  const neighbors = buildTsumNeighbors(strip, maxHop * maxHop);
  const inPath = [];
  for (let i = 0; i < strip.length; i++) {
    inPath.push(false);
  }
  const path = [];
  const grow = function (at) {
    path.push(at);
    inPath[at] = true;
    if (path.length >= 3) {
      const chain = [];
      for (let i = 0; i < path.length; i++) {
        chain.push(strip[path[i]]);
      }
      chain.tsumIdx = +strip[at].tsumIdx;
      out.push(chain);
    }
    if (path.length < maxLen) {
      const next = neighbors[at];
      for (let i = 0; i < next.length; i++) {
        const n = next[i];
        if (!inPath[n] && strip[n].tsumIdx === strip[at].tsumIdx) {
          grow(n);
        }
      }
    }
    path.pop();
    inPath[at] = false;
  };
  if (from !== undefined) {
    grow(from);
  } else {
    for (let s = 0; s < strip.length; s++) {
      grow(s);
    }
  }
  return out;
}
function elsaFlattest(paths, obstacles, floor) {
  const cfg = CoronationElsaConfig;
  let best = null;
  let bestSlant = Infinity;
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i];
    const a = p[0],
      b = p[p.length - 1];
    if (floor !== null && a.y < floor && b.y < floor) {
      continue;
    }
    if (!elsaPathIsClear(p, obstacles, cfg.dragClearance)) {
      continue;
    }
    const slant = elsaSlant(p);
    if (
      best === null ||
      slant < bestSlant ||
      (slant === bestSlant && p.length < best.length)
    ) {
      best = p;
      bestSlant = slant;
    }
  }
  return best;
}
function elsaRowChain(free, obstacles, iced) {
  const cfg = CoronationElsaConfig;
  const rows = elsaRows(free);
  const scored = iced.length > 0;
  for (let t = 0; t < cfg.maxHops.length; t++) {
    const maxHop = cfg.maxHops[t];
    let found = null;
    for (let r = 0; r < rows.length; r++) {
      let strip = [];
      for (let k = 0; k < cfg.rowSpan && r + k < rows.length; k++) {
        strip = strip.concat(rows[r + k]);
      }
      if (strip.length < 3) {
        continue;
      }
      const floor = rows[r][0].y - cfg.rowTolerance;
      const paths = elsaStripChains(strip, maxHop, cfg.rowMaxChain);
      let best = null;
      let over = 0;
      if (scored) {
        let most = -1;
        let tied = [];
        for (let i = 0; i < paths.length; i++) {
          if (elsaFlattest([paths[i]], obstacles, floor) === null) {
            continue;
          }
          const n = elsaPathIsClear(paths[i], obstacles, cfg.overlapClearPx)
            ? elsaOverlap(paths[i], iced)
            : 0;
          if (n > most) {
            most = n;
            tied = [paths[i]];
          } else if (n === most) {
            tied.push(paths[i]);
          }
        }
        best = elsaFlattest(tied, obstacles, floor);
        over = Math.max(0, most);
      } else {
        best = elsaFlattest(paths, obstacles, floor);
      }
      if (best === null || (found !== null && over <= found.overlap)) {
        continue;
      }
      let top = rows[r][0].y;
      for (let i = 0; i < strip.length; i++) {
        top = Math.min(top, strip[i].y);
      }
      found = {
        path: best,
        row: r,
        hop: maxHop,
        top,
        bottom: rows[r][0].y,
        overlap: over,
      };
      if (!scored) {
        break;
      }
    }
    if (found !== null) {
      return found;
    }
  }
  return null;
}
function elsaOverlap(path, iced) {
  const a = path[0],
    b = path[path.length - 1];
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len === 0) {
    return 0;
  }
  const band = CoronationElsaConfig.overlapBandPx;
  let n = 0;
  for (let i = 0; i < iced.length; i++) {
    const d = Math.abs((iced[i].x - a.x) * dy - (iced[i].y - a.y) * dx) / len;
    if (d <= band) {
      n++;
    }
  }
  return n;
}
function elsaChainStays(path, free) {
  const px = CoronationElsaConfig.chainStayPx;
  let stays = 0;
  for (let i = 0; i < path.length; i++) {
    for (let j = 0; j < free.length; j++) {
      const dx = free[j].x - path[i].x,
        dy = free[j].y - path[i].y;
      if (dx * dx + dy * dy <= px * px) {
        stays++;
        break;
      }
    }
  }
  return stays;
}
function elsaWithoutDead(free, dead) {
  if (dead.length === 0) {
    return free;
  }
  const px = CoronationElsaConfig.chainStayPx;
  const out = [];
  for (let i = 0; i < free.length; i++) {
    let on = false;
    for (let j = 0; j < dead.length && !on; j++) {
      const dx = free[i].x - dead[j].x,
        dy = free[i].y - dead[j].y;
      on = dx * dx + dy * dy <= px * px;
    }
    if (!on) {
      out.push(free[i]);
    }
  }
  return out;
}
function elsaPoppable(bubbles, iced) {
  const half = Config.tsumWidth / 2;
  const gap = Config.tsumWidth * CoronationElsaConfig.bubbleIceGap;
  return bubbles.filter(function (b) {
    for (let i = 0; i < iced.length; i++) {
      const dx = iced[i].x + half - b.x,
        dy = iced[i].y + half - b.y;
      if (dx * dx + dy * dy < gap * gap) {
        return false;
      }
    }
    return true;
  });
}
function elsaSalvo(free, obstacles) {
  const cfg = CoronationElsaConfig;
  const paths = calculatePaths(free, -1, false, cfg.salvoMaxChain);
  const out = [];
  const used = [];
  for (let i = 0; i < paths.length && out.length < cfg.salvoChains; i++) {
    const p = paths[i];
    if (p.length < 3 || !elsaPathIsClear(p, obstacles, cfg.dragClearance)) {
      continue;
    }
    if (
      p.some(function (t) {
        return used.indexOf(t) >= 0;
      })
    ) {
      continue;
    }
    out.push(p);
    for (let k = 0; k < p.length; k++) {
      used.push(p[k]);
    }
  }
  return out.length >= 2 ? out : [];
}
function elsaBoardValue(ts) {
  const c = ts.boardClusters,
    n = ts.boardClusterSizes;
  let sum = 0,
    count = 0;
  for (let i = 0; i < c.length && i < n.length; i++) {
    sum += c[i].r * n[i];
    count += n[i];
  }
  return count >= CoronationElsaConfig.dimMinTsums ? sum / count : null;
}
function elsaToScreen(ts, p) {
  return {
    x: Math.floor(
      ts.playOffsetX +
        ((p.x + Config.tsumWidth / 2) * ts.playWidth) / ts.playResizeWidth,
    ),
    y: Math.floor(
      ts.playOffsetY +
        ((p.y + Config.tsumWidth / 2) * ts.playHeight) / ts.playResizeHeight,
    ),
  };
}
var elsaMixed = [];
var elsaMixedRound = "";
function elsaMixedMatch(c) {
  if (c === undefined) {
    return null;
  }
  if (elsaMixedRound !== logRoundKey()) {
    elsaMixed = [];
    elsaMixedRound = logRoundKey();
  }
  const m = CoronationElsaConfig.iceAlikeMatch;
  for (let i = 0; i < elsaMixed.length; i++) {
    const a = elsaMixed[i];
    if (
      Math.abs(a.b - c.b) <= m.hue &&
      Math.abs(a.g - c.g) <= m.sat &&
      Math.abs(a.r - c.r) <= m.val
    ) {
      return a;
    }
  }
  return null;
}
function elsaIsMixed(c) {
  return elsaMixedMatch(c) !== null;
}
function elsaNoteMixed(c) {
  if (c === undefined || elsaIsMixed(c)) {
    return;
  }
  elsaMixed.push({ b: c.b, g: c.g, r: c.r, confirmed: false });
}
function elsaKindVerdict(c, darkened) {
  const a = elsaMixedMatch(c);
  if (a === null || a.confirmed) {
    return;
  }
  if (darkened) {
    a.confirmed = true;
  } else {
    elsaMixed.splice(elsaMixed.indexOf(a), 1);
  }
}
function elsaKindChain(ts, head, pool, obstacles) {
  const cfg = CoronationElsaConfig;
  const kc = cfg.kind;
  const from = Date.now();
  const out = { path: null, pool: pool.length, kept: 0, drops: [], ms: 0 };
  if (!ts.isRunning) {
    return out;
  }
  const base = skillFloorRead(ts, pool, kc.grid, kc.step);
  const at = elsaToScreen(ts, head);
  let finger = at;
  let down = true;
  tapDown(at.x, at.y, kc.grabMs);
  try {
    moveTo(at.x, at.y, kc.moveMs);
    ts.sleep(Math.max(0, kc.ms - kc.grabMs - kc.moveMs));
    const now = skillFloorRead(ts, pool, kc.grid, kc.step);
    const members = [head];
    for (let k = 0; k < pool.length; k++) {
      if (pool[k] === head) {
        continue;
      }
      const drop = base[k] - now[k];
      out.drops.push(drop);
      if (drop < kc.dropMax) {
        members.push(pool[k]);
        out.kept++;
      }
    }
    let path = null;
    for (let t = 0; t < cfg.maxHops.length && path === null; t++) {
      path = elsaFlattest(
        elsaStripChains(members, cfg.maxHops[t], cfg.rowMaxChain, 0),
        obstacles,
        null,
      );
    }
    if (path !== null) {
      for (let j = 1; j < path.length; j++) {
        finger = elsaToScreen(ts, path[j]);
        moveTo(finger.x, finger.y, kc.moveMs);
      }
      out.path = path;
    }
    down = false;
    tapUp(finger.x, finger.y, kc.releaseMs);
  } catch (e) {
    if (down) {
      tapUp(finger.x, finger.y, kc.releaseMs);
    }
    throw e;
  }
  out.ms = Date.now() - from;
  return out;
}
function elsaPostBurstSettleMs(pile) {
  const cfg = CoronationElsaConfig;
  return Math.min(
    cfg.postBurstSettleMaxMs,
    cfg.postBurstSettleMs + pile * cfg.postBurstSettlePerTsumMs,
  );
}
Tsum.prototype.elsaBurstFrozen = function (frozen) {
  if (!this.isRunning) {
    return 0;
  }
  const cfg = CoronationElsaConfig;
  const pile = frozen.slice().sort(function (a, b) {
    return a.y - b.y;
  });
  const taps = Math.min(cfg.burstTaps, pile.length);
  const step = taps > 0 ? Math.max(1, Math.floor(pile.length / taps)) : 1;
  for (let i = 0; i < taps; i++) {
    const p = pile[i * step];
    const x = Math.floor(
      this.playOffsetX +
        ((p.x + Config.tsumWidth / 2) * this.playWidth) / this.playResizeWidth,
    );
    const y = Math.floor(
      this.playOffsetY +
        ((p.y + Config.tsumWidth / 2) * this.playHeight) /
          this.playResizeHeight,
    );
    tap(x, y, cfg.burstTapDuring);
  }
  this.popGameBubbles(this.gameBubbles.length);
  logDebug("skill.elsa.burst", { aimedAt: taps, read: frozen.length });
  return taps;
};
Tsum.prototype.elsaLook = function (closesAt, expected) {
  const cfg = CoronationElsaConfig;
  const expect = expected || 0;
  let free = [];
  let iced = [];
  let waits = 0;
  let pops = 0;
  let popped = 0;
  for (;;) {
    const split = elsaSplitIce(this, this.scanBoardQuick());
    free = split.free;
    iced = split.iced;
    if (
      iced.length === 0 &&
      waits < cfg.settleMaxWaits &&
      free.length < cfg.settledFraction * expect &&
      Date.now() + cfg.settleRetryMs < closesAt
    ) {
      waits++;
      this.sleep(cfg.settleRetryMs);
      continue;
    }
    const poppable = elsaPoppable(this.gameBubbles, iced);
    if (
      poppable.length > 0 &&
      pops < cfg.bubblePopRounds &&
      Date.now() + cfg.bubbleSettleMs < closesAt
    ) {
      pops++;
      popped += poppable.length;
      this.gameBubbles = poppable;
      this.popGameBubbles(poppable.length);
      this.sleep(cfg.bubbleSettleMs);
      continue;
    }
    break;
  }
  const obstacles = iced.slice();
  for (let i = 0; i < this.gameBubbles.length; i++) {
    const b = this.gameBubbles[i];
    obstacles.push({
      x: b.x - Config.tsumWidth / 2,
      y: b.y - Config.tsumWidth / 2,
      pad: Math.max(0, b.r - Config.tsumWidth / 2),
    });
  }
  return { free, iced, obstacles, waits, pops, popped };
};
Tsum.prototype.useCoronationElsaSkill = function (activatedAt, expectTsums) {
  const cfg = CoronationElsaConfig;
  const t0 = activatedAt || Date.now();
  const level = Math.min(Math.max(this.skillLevel, 1), cfg.durationMs.length);
  const windowMs = cfg.durationMs[level - 1];
  const opensAt = t0 + cfg.leadInMs;
  const closesAt = opensAt + windowMs;
  const chainBy = closesAt - cfg.burstTailMs;
  this.sleepUntil(opensAt);
  let expected = expectTsums || 0;
  let looks = 0;
  let chains = 0;
  let starved = 0;
  let starvedRun = 0;
  let bursts = 0;
  let aimedTaps = 0;
  let iced = [];
  let drawn = null;
  let drawnOverIced = 0;
  let dead = [];
  let deadChains = 0;
  let fruitlessChains = 0;
  let kindChains = 0;
  let kindLifts = 0;
  let drawnKind = undefined;
  let bubblesPopped = 0;
  let salvos = 0;
  let salvoDone = cfg.salvos <= 0;
  let salvoChains = 0;
  let roundOver = false;
  let roundCheckedAt = 0;
  let dimRun = 0;
  while (this.isRunning && Date.now() < chainBy) {
    const look = this.elsaLook(chainBy, expected);
    looks++;
    bubblesPopped += look.popped;
    const read = look.free.length + look.iced.length;
    if (read > expected) {
      expected = read;
    }
    if (look.iced.length > 0) {
      iced = look.iced;
    }
    let failed = false;
    if (drawn !== null) {
      const froze = look.iced.length - drawnOverIced;
      failed =
        froze <= 0 && elsaChainStays(drawn, look.free) >= cfg.chainStaysMin;
      if (failed) {
        dead = dead.concat(drawn);
        deadChains++;
        elsaNoteMixed(drawnKind);
        starvedRun++;
      } else if (froze < cfg.chainFreezeMin) {
        fruitlessChains++;
        starvedRun++;
      } else {
        starvedRun = 0;
      }
      drawn = null;
    }
    const live = elsaWithoutDead(look.free, dead);
    const pick = elsaRowChain(live, look.obstacles, look.iced);
    const hidden =
      pick !== null &&
      look.iced.length >= cfg.refreezeMinIced &&
      read < cfg.hiddenIceFraction * expected &&
      look.free.length <= cfg.hiddenIceFreeMax;
    logDebug("skill.elsa.pass", {
      atMs: Date.now() - t0,
      free: look.free.length,
      iced: look.iced.length,
      waits: look.waits,
      pops: look.pops,
      popped: look.popped,
      bubbles: this.gameBubbles.length,
      failed,
      row: pick === null ? -1 : pick.row,
      chainLen: pick === null ? 0 : pick.path.length,
      hop: pick === null ? 0 : pick.hop,
      hidden,
      overlap: pick === null ? 0 : pick.overlap,
    });
    const value = elsaBoardValue(this);
    dimRun = value !== null && value < cfg.dimValueMax ? dimRun + 1 : 0;
    if (dimRun >= 2) {
      logInfo("skill.elsa.roundOver", {
        atMs: Date.now() - t0,
        looks,
        dim: Math.round(value),
      });
      roundOver = true;
      break;
    }
    if (
      (pick === null || starvedRun > 0) &&
      Date.now() - roundCheckedAt >= cfg.roundCheckMs
    ) {
      roundCheckedAt = Date.now();
      if (elsaRoundOver()) {
        logInfo("skill.elsa.roundOver", { atMs: Date.now() - t0, looks });
        roundOver = true;
        break;
      }
    }
    if (
      !salvoDone &&
      (salvos > 0 || look.iced.length <= cfg.salvoMaxIced) &&
      chainBy - Date.now() > cfg.salvoMinLeftMs
    ) {
      const salvo = elsaSalvo(live, look.obstacles);
      if (salvo.length > 0) {
        for (let k = 0; k < salvo.length; k++) {
          this.linkTsums(salvo[k]);
        }
        salvos++;
        logDebug("skill.elsa.salvo", {
          atMs: Date.now() - t0,
          salvo: salvos,
          iced: look.iced.length,
          chains: salvo.map(function (p) {
            return p.length;
          }),
        });
        salvoDone = salvos >= cfg.salvos;
        salvoChains += salvo.length;
        chains += salvo.length;
        drawn = null;
        starvedRun = 0;
        this.sleep(cfg.iceFormMs);
        continue;
      }
      if (salvos > 0) {
        salvoDone = true;
      }
    }
    if (pick === null || hidden) {
      starved++;
      starvedRun = hidden
        ? Math.max(starvedRun + 1, cfg.refreezeStarvedLooks)
        : starvedRun + 1;
      if (
        starvedRun >= cfg.refreezeStarvedLooks &&
        look.iced.length >= cfg.refreezeMinIced &&
        chainBy - Date.now() > cfg.refreezeMinWindowLeftMs
      ) {
        aimedTaps += this.elsaBurstFrozen(look.iced);
        bursts++;
        this.sleep(elsaPostBurstSettleMs(look.iced.length));
        iced = [];
        starvedRun = 0;
        dead = [];
        continue;
      }
      this.sleepUntil(Math.min(Date.now() + cfg.rescanIdleMs, chainBy));
      continue;
    }
    const kindColour = this.boardClusters[+pick.path[0].tsumIdx];
    let path = pick.path;
    let kindRead = false;
    if (cfg.kind.on && elsaIsMixed(kindColour)) {
      const a = pick.path[0],
        b = pick.path[pick.path.length - 1];
      const head = b.y > a.y ? b : a;
      const top = pick.top - cfg.rowTolerance,
        bottom = pick.bottom + cfg.rowTolerance;
      const pool = live.filter(function (p) {
        return p.tsumIdx === head.tsumIdx && p.y >= top && p.y <= bottom;
      });
      const got = elsaKindChain(this, head, pool, look.obstacles);
      logDebug("skill.elsa.kind", {
        atMs: Date.now() - t0,
        planned: pick.path.length,
        chainLen: got.path === null ? 0 : got.path.length,
        pool: got.pool,
        kept: got.kept,
        drops: got.drops,
        ms: got.ms,
      });
      elsaKindVerdict(kindColour, got.kept < got.drops.length);
      kindRead = true;
      if (got.path === null) {
        kindLifts++;
        dead = dead.concat(pick.path);
        continue;
      }
      kindChains++;
      path = got.path;
    } else {
      this.linkTsums(pick.path);
    }
    drawn = path;
    drawnKind = kindRead ? undefined : kindColour;
    drawnOverIced = look.iced.length;
    chains++;
    this.sleep(cfg.iceFormMs);
  }
  if (this.isRunning && !roundOver && elsaRoundOver()) {
    logInfo("skill.elsa.roundOver", { atMs: Date.now() - t0, looks });
    roundOver = true;
  }
  if (this.isRunning && !roundOver) {
    const last = this.elsaLook(Date.now(), expected);
    looks++;
    if (last.iced.length > 0) {
      iced = last.iced;
    }
    aimedTaps += this.elsaBurstFrozen(iced);
    bursts++;
    this.sleep(elsaPostBurstSettleMs(iced.length));
    this.scanBoardQuick();
    this.popGameBubbles(this.gameBubbles.length);
    this.sleepUntil(closesAt);
  }
  logInfo("skill.elsa.done", {
    skillLevel: level,
    windowMs,
    looks,
    chains,
    starvedLooks: starved,
    deadChains,
    fruitlessChains,
    bursts,
    icedLast: iced.length,
    aimedTaps,
    roundOver,
    bubblesPopped,
    salvos,
    salvoChains,
    kindChains,
    kindLifts,
    totalMs: Date.now() - t0,
  });
};
registerSkill({
  types: ["elsa_coronation"],
  chainLimits: { maxChain: 5 },
  extraClusterSlots: 4,
  sweepsBubbles: true,
  orderPaths: function (ts, paths, board) {
    elsaNoteIceAlikes(ts, board);
    const leftover =
      elsaWindowRound === logRoundKey() ? elsaSplitIce(ts, board).iced : [];
    if (leftover.length >= CoronationElsaConfig.leftoverBurstMin) {
      ts.elsaBurstFrozen(leftover);
    }
    return elsaLiveChains(paths, leftover);
  },
  beforeActivate: function (ts) {},
  afterActivate: function (ts, board, activatedAt) {
    elsaWindowRound = logRoundKey();
    ts.useCoronationElsaSkill(activatedAt, board ? board.length : 0);
    return false;
  },
});
var RapunzelPlusConfig = {
  chainLength: [9, 12, 15, 18, 21, 24],
  litFraction: 0.85,
  litPollMs: 50,
  litWaitMs: 2500,
  litMinMs: 1500,
  darkByMs: 700,
  settledFraction: 0.8,
  settleRetryMs: 150,
  settleMaxWaits: 2,
  planReach: 1.35,
  bottomFirst: true,
  fallingBand: 0.25,
  searchBudget: 3e3,
  grabMs: 30,
  dwellMs: 18,
  stepMs: 5,
  stepsPerHop: 2,
  releaseMs: 20,
  clearSettleMs: 400,
  clearSettlePerTsumMs: 25,
  clearSettleMaxMs: 1200,
};
const RapunzelLightGrid = 8;
var rapunzelBaseLight = null;
function rapunzelEdgeLight(ts) {
  const g = RapunzelLightGrid;
  const img = getScreenshotModify(
    ts.playOffsetX,
    ts.playOffsetY,
    ts.playWidth,
    ts.playHeight,
    g,
    g,
    100,
  );
  try {
    const pts = [];
    for (let i = 0; i < g; i++) {
      pts.push({ x: 0, y: i });
    }
    for (let i = 0; i < g; i++) {
      pts.push({ x: g - 1, y: i });
    }
    for (let i = 0; i < g; i++) {
      pts.push({ x: i, y: g - 1 });
    }
    const cols = getImageColors(img, pts);
    const bands = [];
    for (let b = 0; b < 3; b++) {
      let sum = 0;
      for (let i = 0; i < g; i++) {
        const c = cols[b * g + i];
        sum += (c.r + c.g + c.b) / 3;
      }
      bands.push(sum / g);
    }
    return bands;
  } finally {
    releaseImage(img);
  }
}
function rapunzelLitRatio(ts) {
  const base = rapunzelBaseLight;
  if (!base) {
    return 1;
  }
  const now = rapunzelEdgeLight(ts);
  let dimmest = Infinity;
  for (let i = 0; i < now.length && i < base.length; i++) {
    const ratio = base[i] > 1 ? now[i] / base[i] : 1;
    if (ratio < dimmest) {
      dimmest = ratio;
    }
  }
  return dimmest;
}
function rapunzelWaitForBoard(ts, from) {
  const cfg = RapunzelPlusConfig;
  if (!rapunzelBaseLight) {
    return { litMs: 0, sawDark: false, lit: false };
  }
  let sawDark = false;
  let lit = false;
  let blind = false;
  while (ts.isRunning && Date.now() - from < cfg.litWaitMs) {
    const dimmest = rapunzelLitRatio(ts);
    if (dimmest < cfg.litFraction) {
      sawDark = true;
      lit = false;
      blind = false;
    } else if (sawDark) {
      lit = true;
    } else if (Date.now() - from > cfg.darkByMs) {
      blind = true;
    }
    if ((lit || blind) && Date.now() - from >= cfg.litMinMs) {
      break;
    }
    ts.sleep(cfg.litPollMs);
  }
  return { litMs: Date.now() - from, sawDark, lit };
}
function rapunzelSearch(board, maxLen) {
  const cfg = RapunzelPlusConfig;
  if (board.length < 3 || maxLen < 3) {
    return [];
  }
  const threshold = Config.tsumWidth * cfg.planReach;
  const neighbors = buildTsumNeighbors(board, threshold * threshold);
  const components = findTsumComponents(neighbors);
  let best = [];
  for (let c = 0; c < components.length && best.length < maxLen; c++) {
    const comp = components[c];
    if (comp.length < 3 || comp.length <= best.length) {
      continue;
    }
    const found = findLongestTsumPath(
      neighbors,
      comp,
      cfg.searchBudget,
      maxLen,
      cfg.bottomFirst ? board : undefined,
    ).path;
    if (found.length > best.length) {
      best = found;
    }
  }
  const out = [];
  for (let i = 0; i < best.length; i++) {
    out.push(board[best[i]]);
  }
  return out;
}
function rapunzelSettledPart(board, band) {
  let minY = Infinity,
    maxY = -Infinity;
  for (let i = 0; i < board.length; i++) {
    if (board[i].y < minY) {
      minY = board[i].y;
    }
    if (board[i].y > maxY) {
      maxY = board[i].y;
    }
  }
  const line = minY + (maxY - minY) * band;
  const out = [];
  for (let i = 0; i < board.length; i++) {
    if (board[i].y > line) {
      out.push(board[i]);
    }
  }
  return out;
}
function rapunzelChain(board, maxLen) {
  const cfg = RapunzelPlusConfig;
  if (board.length < 3 || maxLen < 3) {
    return null;
  }
  let best = cfg.bottomFirst
    ? rapunzelSearch(rapunzelSettledPart(board, cfg.fallingBand), maxLen)
    : [];
  if (best.length < maxLen) {
    const all = rapunzelSearch(board, maxLen);
    if (all.length > best.length) {
      best = all;
    }
  }
  if (best.length < 3) {
    return null;
  }
  const path = best;
  if (path.length > 1 && path[path.length - 1].y > path[0].y) {
    path.reverse();
  }
  return path;
}
function rapunzelLinkChain(ts, path) {
  if (!ts.isRunning) {
    return 0;
  }
  const cfg = RapunzelPlusConfig;
  const xs = [];
  const ys = [];
  for (let i = 0; i < path.length; i++) {
    xs.push(
      Math.floor(
        ts.playOffsetX +
          ((path[i].x + Config.tsumWidth / 2) * ts.playWidth) /
            ts.playResizeWidth,
      ),
    );
    ys.push(
      Math.floor(
        ts.playOffsetY +
          ((path[i].y + Config.tsumWidth / 2) * ts.playHeight) /
            ts.playResizeHeight,
      ),
    );
  }
  let moves = 1;
  tapDown(xs[0], ys[0], cfg.grabMs);
  moveTo(xs[0], ys[0], cfg.dwellMs);
  for (let i = 1; i < path.length; i++) {
    for (let s = 1; s <= cfg.stepsPerHop; s++) {
      const f = s / (cfg.stepsPerHop + 1);
      moveTo(
        Math.floor(xs[i - 1] + (xs[i] - xs[i - 1]) * f),
        Math.floor(ys[i - 1] + (ys[i] - ys[i - 1]) * f),
        cfg.stepMs,
      );
      moves++;
    }
    moveTo(xs[i], ys[i], cfg.dwellMs);
    moves++;
  }
  tapUp(xs[path.length - 1], ys[path.length - 1], cfg.releaseMs);
  return moves;
}
function rapunzelSettledBoard(ts, expected) {
  const cfg = RapunzelPlusConfig;
  let board = ts.scanBoardQuick();
  let waits = 0;
  while (
    ts.isRunning &&
    waits < cfg.settleMaxWaits &&
    board.length < cfg.settledFraction * expected
  ) {
    waits++;
    ts.sleep(cfg.settleRetryMs);
    const again = ts.scanBoardQuick();
    if (again.length > board.length) {
      board = again;
    }
  }
  return board;
}
registerSkill({
  types: ["rapunzelplus"],
  extraClusterSlots: 1,
  beforeActivate: function (ts) {
    rapunzelBaseLight = rapunzelEdgeLight(ts);
    ts.popGameBubbles(ts.gameBubbles.length);
  },
  afterActivate: function (ts, board, activatedAt) {
    const cfg = RapunzelPlusConfig;
    const t0 = activatedAt || Date.now();
    const level = Math.min(Math.max(ts.skillLevel, 1), cfg.chainLength.length);
    const cap = cfg.chainLength[level - 1];
    const light = rapunzelWaitForBoard(ts, t0);
    const fresh = rapunzelSettledBoard(ts, board ? board.length : 0);
    const path = rapunzelChain(fresh, cap);
    let moves = 0;
    let dragMs = 0;
    const litAtDrag = path ? rapunzelLitRatio(ts) : 0;
    if (path) {
      const dragAt = Date.now();
      moves = rapunzelLinkChain(ts, path);
      dragMs = Date.now() - dragAt;
      ts.sleep(
        Math.min(
          cfg.clearSettleMaxMs,
          cfg.clearSettleMs + path.length * cfg.clearSettlePerTsumMs,
        ),
      );
    }
    logInfo("skill.rapunzel.done", {
      skillLevel: level,
      levelCap: cap,
      chain: path ? path.length : 0,
      read: fresh.length,
      moves,
      dragMs,
      litMs: light.litMs,
      sawDark: light.sawDark,
      lit: light.lit,
      litAtDrag: Math.round(litAtDrag * 100) / 100,
      totalMs: Date.now() - t0,
    });
    return true;
  },
});
var LorcanaAuroraConfig = {
  bubblePollMs: 30,
  bubbleStillSpanMs: 150,
  bubbleSettleReads: 2,
  bubbleMinCount: 3,
  bubbleEarliestMs: 1500,
  bubbleStableTolerance: 4,
  bubbleWaitMs: 9e3,
  sweepWaitMs: 4e3,
  sweepPasses: 2,
  sweepPassGapMs: 150,
  chainAttempts: 3,
  chainMaxAfterCard: 12,
  popChainMin: 6,
  popEveryChains: 2,
  routePasses: 2,
  routeMaxBubbles: 24,
  grabMs: 30,
  dwellMs: 20,
  stepMs: 16,
  stepsPerHop: 0,
  lastHoldMoves: 2,
  releaseMs: 20,
  trackTolerancePx: 14,
  burstCheckMs: 600,
  burstCheckPollMs: 30,
  burstGoneFraction: 0.5,
  burstGoneReads: 2,
  refillPollMs: 80,
  refillStaleReads: 3,
  refillEnoughTsums: 40,
  refillMinMs: 250,
  refillWaitMs: 2500,
  popKeepBubbles: 4,
  tapDuring: 10,
};
var LorcanaAuroraPlay = { longChains: 0 };
function lorcanaAuroraToScreen(ts, p) {
  return {
    x: Math.floor(ts.playOffsetX + (p.x * ts.playWidth) / ts.playResizeWidth),
    y: Math.floor(ts.playOffsetY + (p.y * ts.playHeight) / ts.playResizeHeight),
  };
}
function lorcanaAuroraNearest(list, p, tolerance) {
  let best = null;
  let bestD = Infinity;
  for (let i = 0; i < list.length; i++) {
    const dx = Math.abs(list[i].x - p.x);
    const dy = Math.abs(list[i].y - p.y);
    if (dx <= tolerance && dy <= tolerance && dx + dy < bestD) {
      bestD = dx + dy;
      best = list[i];
    }
  }
  return best;
}
function lorcanaAuroraHeldStill(now, before, tolerance) {
  const held = [];
  for (let i = 0; i < now.length; i++) {
    if (lorcanaAuroraNearest(before, now[i], tolerance) != null) {
      held.push(now[i]);
    }
  }
  return held;
}
function lorcanaAuroraMerge(now, before) {
  const out = now.slice();
  for (let i = 0; i < before.length; i++) {
    if (
      lorcanaAuroraNearest(
        now,
        before[i],
        LorcanaAuroraConfig.trackTolerancePx,
      ) == null
    ) {
      out.push(before[i]);
    }
  }
  return out;
}
function lorcanaAuroraWaitForBubbles(ts, from, until, minCount) {
  const cfg = LorcanaAuroraConfig;
  const history = [];
  let found = [];
  let held = [];
  let old = null;
  let agreed = 0;
  let settled = false;
  let reads = 0;
  while (ts.isRunning && Date.now() < until) {
    const at = Date.now();
    found = lorcanaFindBubbles(ts);
    reads++;
    old = null;
    for (let i = history.length - 1; i >= 0; i--) {
      if (at - history[i].at >= cfg.bubbleStillSpanMs) {
        old = history[i].bubbles;
        break;
      }
    }
    history.push({ at, bubbles: found });
    while (history.length > 1 && at - history[1].at >= cfg.bubbleStillSpanMs) {
      history.shift();
    }
    held = old
      ? lorcanaAuroraHeldStill(found, old, cfg.bubbleStableTolerance)
      : [];
    agreed = held.length >= minCount ? agreed + 1 : 0;
    if (agreed >= cfg.bubbleSettleReads && at - from >= cfg.bubbleEarliestMs) {
      settled = true;
      break;
    }
    ts.sleep(cfg.bubblePollMs);
  }
  const bubbles =
    settled && old != null ? lorcanaAuroraMerge(found, old) : found;
  return {
    bubbles,
    seen: found.length,
    atGate: found.length,
    settled,
    waitMs: Date.now() - from,
    reads,
  };
}
function lorcanaAuroraLookNow(ts, gate) {
  const cfg = LorcanaAuroraConfig;
  const first = lorcanaFindBubbles(ts);
  ts.sleep(cfg.bubblePollMs);
  const found = lorcanaFindBubbles(ts);
  return {
    bubbles: lorcanaAuroraMerge(found, first),
    seen: found.length,
    atGate: gate.atGate,
    settled: gate.settled,
    waitMs: gate.waitMs,
    reads: gate.reads + 2,
  };
}
function lorcanaAuroraCountTsums(ts) {
  const img = ts.playScreenshotSquare();
  let gray = null;
  try {
    gray = buildBoardGray(img);
    return findTsumCount(gray);
  } finally {
    if (gray != null) {
      releaseImage(gray);
    }
    releaseImage(img);
  }
}
function lorcanaAuroraPopOneBubble(ts) {
  const cfg = LorcanaAuroraConfig;
  const bubbles = lorcanaFindBubbles(ts);
  if (bubbles.length < cfg.popKeepBubbles) {
    return false;
  }
  const mid = ts.playResizeWidth / 2;
  let best = 0;
  for (let i = 1; i < bubbles.length; i++) {
    if (
      lorcanaAuroraDistance(bubbles[i], { x: mid, y: mid }) <
      lorcanaAuroraDistance(bubbles[best], { x: mid, y: mid })
    ) {
      best = i;
    }
  }
  const p = lorcanaAuroraToScreen(ts, bubbles[best]);
  tap(p.x, p.y, cfg.tapDuring);
  return true;
}
function lorcanaAuroraAwaitRefill(ts) {
  const cfg = LorcanaAuroraConfig;
  const startedAt = Date.now();
  const until = startedAt + cfg.refillWaitMs;
  let count = lorcanaAuroraCountTsums(ts);
  let peak = count;
  let stale = 0;
  let popped = false;
  while (ts.isRunning && Date.now() < until) {
    if (
      peak >= cfg.refillEnoughTsums &&
      Date.now() - startedAt >= cfg.refillMinMs
    ) {
      break;
    }
    if (stale >= cfg.refillStaleReads) {
      if (popped || !lorcanaAuroraPopOneBubble(ts)) {
        break;
      }
      popped = true;
      stale = 0;
    }
    ts.sleep(cfg.refillPollMs);
    count = lorcanaAuroraCountTsums(ts);
    if (count > peak) {
      peak = count;
      stale = 0;
    } else {
      stale++;
    }
  }
  return {
    refilled: peak >= cfg.refillEnoughTsums,
    count,
    peak,
    popped,
    ms: Date.now() - startedAt,
  };
}
function lorcanaAuroraChainBubbles(ts, look, from, attempt, board) {
  const cfg = LorcanaAuroraConfig;
  const route = lorcanaAuroraRoute(look.bubbles);
  const planned = lorcanaAuroraSpan(route);
  let drag = { moves: 0, reaimed: 0 };
  let burst = { gone: false, left: route.length, checkMs: 0 };
  let dragMs = 0;
  if (route.length >= 2) {
    const dragAt = Date.now();
    drag = lorcanaAuroraDrag(ts, route);
    dragMs = Date.now() - dragAt;
    burst = lorcanaAuroraBurstCheck(ts, route);
  } else if (route.length === 1) {
    const p = lorcanaAuroraToScreen(ts, route[0]);
    tap(p.x, p.y, cfg.tapDuring);
  }
  const fields = {
    chain: route.length,
    seen: look.seen,
    atGate: look.atGate,
    settled: look.settled,
    attempt,
    spanPx: Math.round(planned),
    moves: drag.moves,
    reaimed: drag.reaimed,
    waitMs: look.waitMs,
    reads: look.reads,
    dragMs,
    checkMs: burst.checkMs,
    left: burst.left,
    waitedMs: board.ms,
    tsums: board.count,
    peakTsums: board.peak,
    refilled: board.refilled,
    poppedToFill: board.popped,
    gauge: ts.checkSkillReadinessFast(),
    totalMs: Date.now() - from,
  };
  if (route.length >= 2 && burst.gone) {
    logInfo("skill.lorcanaAurora.done", fields);
  } else if (route.length >= 2) {
    logWarn("skill.lorcanaAurora.stayed", fields);
  } else {
    logWarn("skill.lorcanaAurora.noChain", fields);
  }
  return { chain: route.length, took: route.length >= 2 && burst.gone };
}
function lorcanaAuroraBurstCheck(ts, route) {
  const cfg = LorcanaAuroraConfig;
  const start = Date.now();
  const last = route.map((p) => ({ x: p.x, y: p.y }));
  let left = route.length;
  let goneReads = 0;
  while (ts.isRunning) {
    const now = lorcanaFindBubbles(ts);
    left = 0;
    for (let i = 0; i < last.length; i++) {
      const near = lorcanaAuroraNearest(now, last[i], cfg.trackTolerancePx);
      if (near != null) {
        last[i] = { x: near.x, y: near.y };
        left++;
      }
    }
    goneReads =
      left <= route.length * cfg.burstGoneFraction ? goneReads + 1 : 0;
    if (goneReads >= cfg.burstGoneReads) {
      return { gone: true, left, checkMs: Date.now() - start };
    }
    if (Date.now() - start >= cfg.burstCheckMs) {
      break;
    }
    ts.sleep(cfg.burstCheckPollMs);
  }
  return { gone: false, left, checkMs: Date.now() - start };
}
function lorcanaAuroraDistance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}
function lorcanaAuroraSpan(route) {
  let sum = 0;
  for (let i = 1; i < route.length; i++) {
    sum += lorcanaAuroraDistance(route[i - 1], route[i]);
  }
  return sum;
}
function lorcanaAuroraGreedy(pts, start) {
  const left = pts.slice();
  const route = [left.splice(start, 1)[0]];
  while (left.length > 0) {
    const from = route[route.length - 1];
    let far = 0;
    for (let i = 1; i < left.length; i++) {
      if (
        lorcanaAuroraDistance(left[i], from) >
        lorcanaAuroraDistance(left[far], from)
      ) {
        far = i;
      }
    }
    route.push(left.splice(far, 1)[0]);
  }
  return route;
}
function lorcanaAurora2Opt(route, passes) {
  for (let pass = 0; pass < passes; pass++) {
    let improved = false;
    for (let i = 1; i < route.length - 1; i++) {
      for (let j = i + 1; j < route.length; j++) {
        const before =
          lorcanaAuroraDistance(route[i - 1], route[i]) +
          (j + 1 < route.length
            ? lorcanaAuroraDistance(route[j], route[j + 1])
            : 0);
        const after =
          lorcanaAuroraDistance(route[i - 1], route[j]) +
          (j + 1 < route.length
            ? lorcanaAuroraDistance(route[i], route[j + 1])
            : 0);
        if (after > before) {
          const flipped = route.slice(i, j + 1).reverse();
          for (let k = 0; k < flipped.length; k++) {
            route[i + k] = flipped[k];
          }
          improved = true;
        }
      }
    }
    if (!improved) {
      break;
    }
  }
  return route;
}
function lorcanaAuroraRoute(bubbles) {
  const cfg = LorcanaAuroraConfig;
  const pts = [];
  for (let i = 0; i < bubbles.length && i < cfg.routeMaxBubbles; i++) {
    pts.push({ x: bubbles[i].x, y: bubbles[i].y });
  }
  if (pts.length < 2) {
    return pts;
  }
  let best = [];
  let bestSpan = -1;
  for (let start = 0; start < pts.length; start++) {
    const route = lorcanaAurora2Opt(
      lorcanaAuroraGreedy(pts, start),
      cfg.routePasses,
    );
    const span = lorcanaAuroraSpan(route);
    if (span > bestSpan) {
      bestSpan = span;
      best = route;
    }
  }
  return best;
}
function lorcanaAuroraDrag(ts, route) {
  if (!ts.isRunning || route.length < 2) {
    return { moves: 0, reaimed: 0 };
  }
  const cfg = LorcanaAuroraConfig;
  let moves = 1;
  let reaimed = 0;
  let at = lorcanaAuroraToScreen(ts, route[0]);
  tapDown(at.x, at.y, cfg.grabMs);
  moveTo(at.x, at.y, cfg.dwellMs);
  for (let i = 1; i < route.length; i++) {
    const now = lorcanaFindBubbles(ts);
    for (let j = i; j < route.length; j++) {
      const near = lorcanaAuroraNearest(now, route[j], cfg.trackTolerancePx);
      if (near == null) {
        continue;
      }
      if (
        Math.abs(near.x - route[j].x) > 2 ||
        Math.abs(near.y - route[j].y) > 2
      ) {
        reaimed++;
      }
      route[j] = { x: near.x, y: near.y };
    }
    const to = lorcanaAuroraToScreen(ts, route[i]);
    for (let s = 1; s <= cfg.stepsPerHop; s++) {
      const f = s / (cfg.stepsPerHop + 1);
      moveTo(
        Math.floor(at.x + (to.x - at.x) * f),
        Math.floor(at.y + (to.y - at.y) * f),
        cfg.stepMs,
      );
      moves++;
    }
    moveTo(to.x, to.y, cfg.dwellMs);
    moves++;
    at = to;
  }
  for (let k = 0; k < cfg.lastHoldMoves; k++) {
    moveTo(at.x, at.y, cfg.dwellMs);
    moves++;
  }
  tapUp(at.x, at.y, cfg.releaseMs);
  return { moves, reaimed };
}
function lorcanaAuroraSweepBubbles(ts, from) {
  const cfg = LorcanaAuroraConfig;
  const look = lorcanaAuroraWaitForBubbles(
    ts,
    from,
    from + cfg.sweepWaitMs,
    cfg.bubbleMinCount,
  );
  let tapped = 0;
  const pop = (list) => {
    for (let i = 0; i < list.length && ts.isRunning; i++) {
      const p = lorcanaAuroraToScreen(ts, list[i]);
      tap(p.x, p.y, cfg.tapDuring);
      tapped++;
    }
  };
  let targets = look.bubbles;
  let left = 0;
  let passes = 0;
  while (targets.length > 0 && passes < cfg.sweepPasses && ts.isRunning) {
    pop(targets);
    passes++;
    ts.sleep(cfg.sweepPassGapMs);
    targets = lorcanaFindBubbles(ts);
    left = targets.length;
    if (left <= 1) {
      break;
    }
  }
  ts.gameBubbles = [];
  lorcanaEndSkillQuiet();
  logInfo("skill.lorcanaAurora.swept", {
    seen: look.seen,
    settled: look.settled,
    waitMs: look.waitMs,
    reads: look.reads,
    popped: look.bubbles.length,
    passes,
    left,
    tapped,
    totalMs: Date.now() - from,
  });
}
registerSkill({
  types: ["auroraink"],
  sweepsBubbles: true,
  claimsBubbles: function (_ts) {
    return gLorcana.transformed;
  },
  chainLimits: function () {
    return gLorcana.transformed
      ? { maxChain: LorcanaAuroraConfig.chainMaxAfterCard }
      : {};
  },
  popBubblesAfterChain: function (ts, chainLength) {
    const cfg = LorcanaAuroraConfig;
    if (!gLorcana.transformed || chainLength < cfg.popChainMin) {
      return 0;
    }
    LorcanaAuroraPlay.longChains++;
    if (
      LorcanaAuroraPlay.longChains < cfg.popEveryChains ||
      ts.gameBubbles.length === 0
    ) {
      return 0;
    }
    LorcanaAuroraPlay.longChains = 0;
    return 1;
  },
  afterActivate: function (ts, _board, activatedAt) {
    const t0 = activatedAt || Date.now();
    if (!gLorcana.transformed) {
      skillRandomizeAndWait(ts);
      lorcanaAuroraSweepBubbles(ts, t0);
      return true;
    }
    const cfg = LorcanaAuroraConfig;
    const until = t0 + cfg.bubbleWaitMs;
    for (
      let attempt = 1;
      attempt <= cfg.chainAttempts && ts.isRunning;
      attempt++
    ) {
      const gate = lorcanaAuroraWaitForBubbles(
        ts,
        t0,
        until,
        cfg.bubbleMinCount,
      );
      const board = lorcanaAuroraAwaitRefill(ts);
      const look = lorcanaAuroraLookNow(ts, gate);
      const result = lorcanaAuroraChainBubbles(ts, look, t0, attempt, board);
      if (result.took || result.chain < 2 || Date.now() >= until) {
        break;
      }
    }
    LorcanaAuroraPlay.longChains = 0;
    return true;
  },
});
var GastonConfig = {
  durationMs: [4e3, 4400, 4800, 5200, 5600, 6e3],
  pollMs: 80,
  enoughTsums: 36,
  countNoise: 2,
  stillReads: 2,
  openMinMs: 3500,
  openFloorMs: 4600,
  openWaitMs: 6500,
  fillMinMs: 800,
  fillWaitMs: 1500,
  popPerTsumMs: 90,
  popTailMs: 400,
  landMs: 250,
  rescanIdleMs: 120,
  minChain: 3,
  searchSteps: 3e3,
  frontierAvoid: 1.2,
  crossAvoid: 0.7,
  hopReach: 1.6,
  paintMs: 80,
  paintGrid: 3,
  paintStep: 2,
  paintRise: 12,
  paintBlackoutMs: 1e3,
  deadRetries: 2,
  strayPaint: 12,
  carryMatch: 0.6,
  hemButtons: [
    { x: 30, y: 214 },
    { x: 170, y: 214 },
  ],
  hemButtonAvoid: 1,
  bubbleAvoid: 1,
  bubbleBandFrom: 0.68,
  bandParam2: 14,
  bandMaxRadius: 20,
  hardParam2: 24,
  bubbleDarkMax: 0.03,
  bubbleWhiteMax: 0.4,
  bubbleMemoryMs: 12e3,
  bubbleMatch: 1.2,
  bubbleHem: 0.1,
  bubbleGold: 0.3,
  hudBand: 1.25,
  paintedHudBand: 0.6,
  grabMs: 10,
  dwellMs: 30,
  releaseMs: 10,
  rewind: true,
  checkEvery: 4,
  checkSpan: 4,
  coinLag: 2,
  coinFrom: 4,
  checkMinSpan: 4,
  coinBackFrom: 2,
  rewindGraceMs: 500,
  countSlack: 3,
  stopFrom: 8,
  lastRewindRoomMs: 600,
  firstRewindRoomMs: 400,
  coinSettleMs: 80,
  coinGrid: 3,
  coinStep: 2,
  coinShare: 0.2,
  maxRewinds: 3,
  restartBelow: 3,
  restartSkip: 3,
  replanFirstHop: 1.5,
  passesBeforeHold: 2,
  cancelTapMs: 10,
  bubbleReserve: 1,
  bubbleEarnChain: 12,
  cancelMinChain: 10,
  surplusBubbles: 2,
  cancelDrop: 8,
  cancelCheckMs: 400,
  cancelPollMs: 40,
  cancelCheckMin: 10,
  noCancelTailMs: 800,
  nextPassMs: 1500,
  closeChainMax: 32,
  holdPastCloseMs: 300,
  antlerReleaseMs: 100,
  closeSlackMs: 120,
  antlerEarlyMs: 700,
  antlerProbe: { x: 300, y: 250 },
  antlerMinRed: 110,
  antlerRedOverBlue: 30,
  antlerMs: 8450,
  tapToCloseMs: 9650,
  antlerUpMs: [800, 2e3],
  closeLeadMs: 300,
  hopOverMs: 6,
  holdSliceMs: 50,
  gaugeWaitMs: 4500,
  chargeMinChain: 12,
  gaugeChain: 24,
  closeRetries: 2,
  chargeMinMs: 300,
  chargeTailMs: 1500,
  spamTapMs: 10,
  spamPageCheckMs: 500,
  flashRetryMs: 600,
  mixedBelow: 15,
  mixedFrom: 15,
  mixedChainMs: 1e3,
  convertChainMs: 1500,
  convertReads: 3,
};
var gastonClaimRound = 0;
var gastonWindowRound = 0;
var gastonWindowUntil = 0;
var gastonWindowT0 = 0;
var gastonCycleMs = 0;
var gastonCycleRound = 0;
var gastonAntlers = { up: -1, onAt: 0, offAt: 0 };
var gastonCarry = [];
var gastonCarryRead = false;
var gastonBubbleMemory = [];
var gastonBubbleRound = 0;
function gastonActivated(ts) {
  return ts.roundStartedAt !== 0 && gastonClaimRound === ts.roundStartedAt;
}
function gastonRoundOver() {
  return isRoundOverPage(gPages.detect(1, 0, inRoundPages()));
}
function gastonWatchAntlers(ts) {
  const cfg = GastonConfig;
  const p = ts.toRealXY(cfg.antlerProbe.x, cfg.antlerProbe.y);
  const x = Math.max(0, p.x - 1);
  const y = Math.max(0, p.y - 1);
  const img = getScreenshotModify(x, y, 3, 3, 0, 0, 100);
  let up = 0;
  try {
    const c = getImageColor(img, p.x - x, p.y - y);
    up = c.r >= cfg.antlerMinRed && c.r - c.b >= cfg.antlerRedOverBlue ? 1 : 0;
  } finally {
    releaseImage(img);
  }
  if (up === gastonAntlers.up) {
    return;
  }
  if (up === 1) {
    gastonAntlers.onAt = Date.now();
  }
  if (up === 0 && gastonAntlers.up === 1) {
    gastonAntlers.offAt = Date.now();
  }
  gastonAntlers.up = up;
}
function gastonDragEstimate(chain) {
  const cfg = GastonConfig;
  return cfg.grabMs + cfg.releaseMs + chain * (cfg.dwellMs + cfg.hopOverMs);
}
function gastonCountTsums(ts) {
  const img = ts.playScreenshotSquare();
  let gray = null;
  try {
    gray = buildBoardGray(img);
    return findTsumCount(gray);
  } finally {
    if (gray != null) {
      releaseImage(gray);
    }
    releaseImage(img);
  }
}
function gastonAwaitBoard(ts, until, notBefore) {
  const cfg = GastonConfig;
  let count = gastonCountTsums(ts);
  let peak = count;
  let held = 0;
  let full = false;
  while (ts.isRunning && Date.now() < until) {
    if (
      Date.now() >= notBefore &&
      count >= cfg.enoughTsums &&
      held >= cfg.stillReads
    ) {
      full = true;
      break;
    }
    ts.sleep(cfg.pollMs);
    const now = gastonCountTsums(ts);
    held = now > count + cfg.countNoise ? 0 : held + 1;
    count = now;
    if (count > peak) {
      peak = count;
    }
    gastonWatchAntlers(ts);
  }
  if (full) {
    ts.sleep(cfg.landMs);
  }
  return { peak, full };
}
function gastonSpamSkill(ts, until) {
  const cfg = GastonConfig;
  const charge = { taps: 0, ready: false, onBoard: true };
  let checkedAt = Date.now();
  while (ts.isRunning && Date.now() < until) {
    if (Date.now() - checkedAt >= cfg.spamPageCheckMs) {
      checkedAt = Date.now();
      if (gastonRoundOver()) {
        charge.onBoard = false;
        return charge;
      }
    }
    ts.tap(Button.gameSkill1, cfg.spamTapMs);
    charge.taps++;
    if (ts.checkSkillReadinessFast() === "active") {
      charge.ready = true;
      return charge;
    }
    gastonWatchAntlers(ts);
  }
  return charge;
}
function gastonGastons(ts, board) {
  const sizes = [];
  for (let c = 0; c < ts.boardClusters.length; c++) {
    sizes.push(0);
  }
  for (let i = 0; i < board.length; i++) {
    const c = +board[i].tsumIdx;
    if (c >= 0 && c < sizes.length) {
      sizes[c]++;
    }
  }
  let biggest = -1;
  for (let c = 0; c < sizes.length; c++) {
    if (sizes[c] > 0 && (biggest < 0 || sizes[c] > sizes[biggest])) {
      biggest = c;
    }
  }
  const out = [];
  for (let i = 0; i < board.length; i++) {
    if (+board[i].tsumIdx === biggest) {
      out.push(board[i]);
    }
  }
  return out;
}
function gastonBubbles(ts, board) {
  const cfg = GastonConfig;
  const bc = GameBubbleConfig;
  const hem = cfg.bubbleHem;
  const h = Math.min(
    Math.round(ts.playHeight * (1 + hem)),
    ts.screenHeight - ts.playOffsetY,
  );
  const outH = Math.round((ts.playResizeHeight * h) / ts.playHeight);
  const img = getScreenshotModify(
    ts.playOffsetX,
    ts.playOffsetY,
    ts.playWidth,
    h,
    ts.playResizeWidth,
    outH,
    100,
  );
  let gray = null;
  const hard = [];
  const low = [];
  const bandFrom = outH * cfg.bubbleBandFrom;
  let gold = [];
  let hardKept;
  let lowKept;
  try {
    gray = buildBoardGray(img);
    const found = houghCircles(
      gray,
      3,
      1,
      bc.minDist,
      bc.param1,
      cfg.hardParam2,
      bc.minRadius,
      bc.maxRadius,
    );
    for (let k = 0; k < found.length; k++) {
      hard.push({ x: found[k].x, y: found[k].y, r: found[k].radius });
    }
    const band = houghCircles(
      gray,
      3,
      1,
      bc.minDist,
      bc.param1,
      cfg.bandParam2,
      bc.minRadius,
      cfg.bandMaxRadius,
    );
    for (let k = 0; k < band.length; k++) {
      if (band[k].y < bandFrom) {
        continue;
      }
      low.push({ x: band[k].x, y: band[k].y, r: band[k].radius, band: true });
    }
    hardKept = gastonBubbleLooks(img, gastonNotButtons(hard));
    lowKept = gastonBubbleLooks(img, gastonNotButtons(low));
    if (board) {
      gold = gastonGoldCircles(img, board, bandFrom);
    }
  } finally {
    if (gray != null) {
      releaseImage(gray);
    }
    releaseImage(img);
  }
  const out = hardKept.slice();
  for (let k = 0; k < lowKept.length; k++) {
    if (!gastonBubbleNear(lowKept[k], out, bc.minDist)) {
      out.push(lowKept[k]);
    }
  }
  for (let k = 0; k < gold.length; k++) {
    if (!gastonBubbleNear(gold[k], out, bc.minDist)) {
      out.push({
        x: gold[k].x,
        y: gold[k].y,
        r: (bc.minRadius + bc.maxRadius) / 2,
        gold: true,
      });
    }
  }
  return gastonRememberBubbles(ts, out);
}
function gastonBubbleLooks(img, circles) {
  const cfg = GastonConfig;
  const size = getImageSize(img);
  const pts = [];
  const per = [];
  for (let k = 0; k < circles.length; k++) {
    const c = circles[k];
    const r = 0.7 * (c.r || GameBubbleConfig.minRadius);
    let n = 0;
    for (let dx = -r; dx <= r; dx += 2) {
      for (let dy = -r; dy <= r; dy += 2) {
        if (dx * dx + dy * dy > r * r) {
          continue;
        }
        const x = Math.round(c.x + dx);
        const y = Math.round(c.y + dy);
        if (x < 0 || y < 0 || x >= size.width || y >= size.height) {
          continue;
        }
        pts.push({ x, y });
        n++;
      }
    }
    per.push(n);
  }
  if (pts.length === 0) {
    return circles;
  }
  const colors = getImageColors(img, pts);
  const out = [];
  let at = 0;
  for (let k = 0; k < circles.length; k++) {
    let dark = 0;
    let white = 0;
    for (let n = 0; n < per[k]; n++) {
      const c = colors[at + n];
      const hi = Math.max(c.r, c.g, c.b);
      const lo = Math.min(c.r, c.g, c.b);
      if (hi < 64) {
        dark++;
      }
      if (hi > 217 && hi - lo < 0.25 * hi) {
        white++;
      }
    }
    at += per[k];
    if (
      per[k] === 0 ||
      (dark <= cfg.bubbleDarkMax * per[k] &&
        white <= cfg.bubbleWhiteMax * per[k])
    ) {
      out.push(circles[k]);
    }
  }
  return out;
}
function gastonTappableBubbles(bubbles) {
  const out = [];
  for (let i = 0; i < bubbles.length; i++) {
    if (!bubbles[i].soft) {
      out.push(bubbles[i]);
    }
  }
  return out;
}
function gastonBubbleNear(b, list, dist) {
  for (let i = 0; i < list.length; i++) {
    const dx = list[i].x - b.x;
    const dy = list[i].y - b.y;
    if (dx * dx + dy * dy < dist * dist) {
      return true;
    }
  }
  return false;
}
function gastonRememberBubbles(ts, read) {
  const cfg = GastonConfig;
  const now = Date.now();
  if (gastonBubbleRound !== ts.roundStartedAt) {
    gastonBubbleMemory = [];
    gastonBubbleRound = ts.roundStartedAt;
  }
  const match = Config.tsumWidth * cfg.bubbleMatch;
  const out = read.slice();
  const next = [];
  for (let i = 0; i < read.length; i++) {
    next.push({ x: read[i].x, y: read[i].y, r: read[i].r, lastSeen: now });
  }
  for (let k = 0; k < gastonBubbleMemory.length; k++) {
    const old = gastonBubbleMemory[k];
    if (gastonBubbleNear(old, read, match)) {
      continue;
    }
    if (now - (old.lastSeen || 0) > cfg.bubbleMemoryMs) {
      continue;
    }
    next.push(old);
    out.push({ x: old.x, y: old.y, r: old.r, soft: true });
  }
  gastonBubbleMemory = next;
  return out;
}
function gastonForgetBubble(b) {
  const match = Config.tsumWidth * GastonConfig.bubbleMatch;
  gastonBubbleMemory = gastonBubbleMemory.filter(function (p) {
    const dx = p.x - b.x;
    const dy = p.y - b.y;
    return dx * dx + dy * dy >= match * match;
  });
}
function gastonNotButtons(bubbles) {
  const cfg = GastonConfig;
  const avoid = Config.tsumWidth * cfg.hemButtonAvoid;
  const avoidSq = avoid * avoid;
  const out = [];
  for (let b = 0; b < bubbles.length; b++) {
    let button = false;
    for (let k = 0; k < cfg.hemButtons.length; k++) {
      const dx = bubbles[b].x - cfg.hemButtons[k].x;
      const dy = bubbles[b].y - cfg.hemButtons[k].y;
      if (dx * dx + dy * dy < avoidSq) {
        button = true;
        break;
      }
    }
    if (!button) {
      out.push(bubbles[b]);
    }
  }
  return out;
}
function gastonBubbleWorth(bubbles, board, gastons) {
  const half = Config.tsumWidth / 2;
  const hud = Config.tsumWidth * GastonConfig.hudBand;
  const blast = GameBubbleConfig.blastReach * Config.tsumWidth;
  for (let b = 0; b < bubbles.length; b++) {
    const reach = bubbles[b].r + blast;
    const reachSq = reach * reach;
    let near = 0;
    for (let i = 0; i < board.length; i++) {
      const cy = board[i].y + half;
      if (cy < hud || gastons.indexOf(board[i]) >= 0) {
        continue;
      }
      const dx = board[i].x + half - bubbles[b].x;
      const dy = cy - bubbles[b].y;
      if (dx * dx + dy * dy <= reachSq) {
        near++;
      }
    }
    bubbles[b].near = near;
  }
}
function gastonFreeBoard(board, bubbles, band) {
  const half = Config.tsumWidth / 2;
  const hud = Config.tsumWidth * band;
  const avoid = Config.tsumWidth * GastonConfig.bubbleAvoid;
  const avoidSq = avoid * avoid;
  const out = [];
  for (let i = 0; i < board.length; i++) {
    const cx = board[i].x + half;
    const cy = board[i].y + half;
    if (cy < hud) {
      continue;
    }
    let clear = true;
    for (let b = 0; b < bubbles.length; b++) {
      const dx = bubbles[b].x - cx;
      const dy = bubbles[b].y - cy;
      if (dx * dx + dy * dy < avoidSq) {
        clear = false;
        break;
      }
    }
    if (clear) {
      out.push(board[i]);
    }
  }
  return out;
}
function gastonLeftovers(board, gastons) {
  const hud = Config.tsumWidth * GastonConfig.hudBand - Config.tsumWidth / 2;
  const out = [];
  for (let i = 0; i < board.length; i++) {
    if (board[i].y >= hud && gastons.indexOf(board[i]) < 0) {
      out.push(board[i]);
    }
  }
  return out;
}
function gastonWithout(board, avoid) {
  const near = Config.tsumWidth / 2;
  const nearSq = near * near;
  const out = [];
  for (let i = 0; i < board.length; i++) {
    const dx = board[i].x - avoid.x;
    const dy = board[i].y - avoid.y;
    if (dx * dx + dy * dy >= nearSq) {
      out.push(board[i]);
    }
  }
  return out;
}
function gastonSegmentNear(a, b, p, rSq) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  let t = len > 0 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / len : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const ex = a.x + t * dx - p.x;
  const ey = a.y + t * dy - p.y;
  return ex * ex + ey * ey < rSq;
}
function gastonNeighbors(board, bubbles) {
  const half = Config.tsumWidth / 2;
  const reachSq =
    Config.tsumWidth *
    GastonConfig.hopReach *
    Config.tsumWidth *
    GastonConfig.hopReach;
  const cross = Config.tsumWidth * GastonConfig.crossAvoid;
  const crossSq = cross * cross;
  const centres = [];
  for (let i = 0; i < board.length; i++) {
    centres.push({ x: board[i].x + half, y: board[i].y + half });
  }
  const neighbors = buildTsumNeighbors(centres, reachSq);
  for (let i = 0; i < neighbors.length; i++) {
    const kept = [];
    for (let k = 0; k < neighbors[i].length; k++) {
      const j = neighbors[i][k];
      let clean = true;
      for (let o = 0; o < centres.length && clean; o++) {
        if (
          o !== i &&
          o !== j &&
          gastonSegmentNear(centres[i], centres[j], centres[o], crossSq)
        ) {
          clean = false;
        }
      }
      for (let b = 0; b < bubbles.length && clean; b++) {
        if (
          gastonSegmentNear(
            centres[i],
            centres[j],
            bubbles[b],
            bubbles[b].r * bubbles[b].r,
          )
        ) {
          clean = false;
        }
      }
      if (clean) {
        kept.push(j);
      }
    }
    neighbors[i] = kept;
  }
  return neighbors;
}
function gastonChain(board, bubbles) {
  const cfg = GastonConfig;
  if (board.length < cfg.minChain) {
    return null;
  }
  const neighbors = gastonNeighbors(board, bubbles);
  const comps = findTsumComponents(neighbors);
  comps.sort(function (a, b) {
    return b.length - a.length;
  });
  let best = [];
  for (let c = 0; c < comps.length; c++) {
    const comp = comps[c];
    if (comp.length <= best.length || comp.length < cfg.minChain) {
      break;
    }
    const points = [];
    const all = [];
    const local = [];
    for (let i = 0; i < board.length; i++) {
      local.push(-1);
    }
    for (let i = 0; i < comp.length; i++) {
      points.push(board[comp[i]]);
      all.push(i);
      local[comp[i]] = i;
    }
    const sub = [];
    for (let i = 0; i < comp.length; i++) {
      const row = [];
      const nbrs = neighbors[comp[i]];
      for (let k = 0; k < nbrs.length; k++) {
        row.push(local[nbrs[k]]);
      }
      sub.push(row);
    }
    const route = findLongestTsumPath(sub, all, cfg.searchSteps).path;
    if (route.length > best.length) {
      best = [];
      for (let i = 0; i < route.length; i++) {
        best.push(points[route[i]]);
      }
    }
  }
  return best.length >= cfg.minChain ? best : null;
}
function gastonChainFrom(head, gastons, bubbles) {
  const cfg = GastonConfig;
  const points = [head];
  for (let i = 0; i < gastons.length; i++) {
    if (gastons[i] !== head) {
      points.push(gastons[i]);
    }
  }
  if (points.length < cfg.minChain) {
    return null;
  }
  const route = findLongestTsumPath(
    gastonNeighbors(points, bubbles),
    [0],
    cfg.searchSteps,
  ).path;
  if (route.length < cfg.minChain) {
    return null;
  }
  const path = [];
  for (let i = 0; i < route.length; i++) {
    path.push(points[route[i]]);
  }
  return path;
}
function gastonOrient(path, leftovers) {
  if (!path || path.length < 2) {
    return path;
  }
  if (
    gastonEndRisk(path[path.length - 1], leftovers) <
    gastonEndRisk(path[0], leftovers)
  ) {
    path.reverse();
  }
  return path;
}
function gastonEndRisk(end, leftovers) {
  const avoid = Config.tsumWidth * GastonConfig.frontierAvoid;
  const avoidSq = avoid * avoid;
  for (let i = 0; i < leftovers.length; i++) {
    const dx = leftovers[i].x - end.x;
    const dy = leftovers[i].y - end.y;
    if (dx * dx + dy * dy < avoidSq) {
      return end.y + Config.screenResize;
    }
  }
  return end.y;
}
function gastonBiggestCluster(board) {
  const sizes = {};
  let biggest = 0;
  for (let i = 0; i < board.length; i++) {
    const n = (sizes[board[i].tsumIdx] || 0) + 1;
    sizes[board[i].tsumIdx] = n;
    if (n > biggest) {
      biggest = n;
    }
  }
  return biggest;
}
function gastonToScreen(ts, p) {
  return {
    x: Math.floor(
      ts.playOffsetX +
        ((p.x + Config.tsumWidth / 2) * ts.playWidth) / ts.playResizeWidth,
    ),
    y: Math.floor(
      ts.playOffsetY +
        ((p.y + Config.tsumWidth / 2) * ts.playHeight) / ts.playResizeHeight,
    ),
  };
}
function gastonFloorRead(ts, board) {
  return skillFloorRead(
    ts,
    board,
    GastonConfig.paintGrid,
    GastonConfig.paintStep,
  );
}
function gastonGold(c) {
  return (
    c.r >= c.g &&
    c.r > 209 &&
    c.r - c.b > 0.5 * c.r &&
    c.g - c.b > 0.6 * (c.r - c.b)
  );
}
function gastonGoldCircles(img, board, fromY) {
  const cfg = GastonConfig;
  const half = Config.tsumWidth / 2;
  const size = getImageSize(img);
  const pts = [];
  const at = [];
  for (let k = 0; k < board.length; k++) {
    const cx = board[k].x + half;
    const cy = board[k].y + half;
    if (cy < fromY) {
      continue;
    }
    at.push({ x: cx, y: cy });
    for (let i = -cfg.coinGrid; i <= cfg.coinGrid; i++) {
      for (let j = -cfg.coinGrid; j <= cfg.coinGrid; j++) {
        pts.push({
          x: Math.min(
            size.width - 1,
            Math.max(0, Math.round(cx + i * cfg.coinStep)),
          ),
          y: Math.min(
            size.height - 1,
            Math.max(0, Math.round(cy + j * cfg.coinStep)),
          ),
        });
      }
    }
  }
  if (at.length === 0) {
    return [];
  }
  const colors = getImageColors(img, pts);
  const per = (2 * cfg.coinGrid + 1) * (2 * cfg.coinGrid + 1);
  const out = [];
  for (let k = 0; k < at.length; k++) {
    let gold = 0;
    for (let n = 0; n < per; n++) {
      if (gastonGold(colors[k * per + n])) {
        gold++;
      }
    }
    if (gold >= cfg.bubbleGold * per) {
      out.push(at[k]);
    }
  }
  return out;
}
function gastonCoins(img, path, from, to) {
  const cfg = GastonConfig;
  const half = Config.tsumWidth / 2;
  const size = getImageSize(img);
  const maxX = size.width - 1;
  const maxY = size.height - 1;
  const pts = [];
  for (let k = from; k <= to; k++) {
    for (let i = -cfg.coinGrid; i <= cfg.coinGrid; i++) {
      for (let j = -cfg.coinGrid; j <= cfg.coinGrid; j++) {
        pts.push({
          x: Math.min(
            maxX,
            Math.max(0, Math.round(path[k].x + half + i * cfg.coinStep)),
          ),
          y: Math.min(
            maxY,
            Math.max(0, Math.round(path[k].y + half + j * cfg.coinStep)),
          ),
        });
      }
    }
  }
  const colors = getImageColors(img, pts);
  const per = (2 * cfg.coinGrid + 1) * (2 * cfg.coinGrid + 1);
  const out = [];
  for (let k = 0; k <= to - from; k++) {
    let gold = 0;
    for (let n = 0; n < per; n++) {
      const c = colors[k * per + n];
      if (gastonGold(c)) {
        gold++;
      }
    }
    out.push(gold >= cfg.coinShare * per);
  }
  return out;
}
function gastonStalled(ts, path, at, end, drag) {
  const cfg = GastonConfig;
  const last = end ? at : at - cfg.coinLag;
  const first = Math.max(cfg.coinFrom, last - cfg.checkSpan + 1);
  if (last - first + 1 < cfg.checkMinSpan) {
    return -1;
  }
  const img = ts.playScreenshotSquare();
  try {
    const span = gastonCoins(img, path, first, last);
    let back = -1;
    if (span.indexOf(true) < 0) {
      back = 0;
      const before =
        first > cfg.coinBackFrom
          ? gastonCoins(img, path, cfg.coinBackFrom, first - 1)
          : [];
      for (let k = before.length - 1; k >= 0; k--) {
        if (before[k]) {
          back = cfg.coinBackFrom + k;
          break;
        }
      }
    }
    if (end) {
      const all = gastonCoins(img, path, cfg.coinFrom, last);
      drag.coins = all
        .map(function (c) {
          return c ? "C" : ".";
        })
        .join("");
    }
    return back;
  } finally {
    releaseImage(img);
  }
}
function gastonLinkChain(ts, path, holds, holdUntil, closeAt, slot, oracle) {
  const drag = {
    path: [],
    ms: 0,
    overMs: 0,
    held: false,
    heldMs: 0,
    releasedAt: 0,
    dead: false,
    stray: false,
    gastons: null,
    rise: null,
    rises: null,
    leftovers: [],
    count: null,
    countLate: null,
    rewinds: [],
    stallCounts: [],
    countKept: 0,
    coins: null,
    trimmed: 0,
    planned: null,
    startedAt: 0,
    slotEnd: 0,
    closing: false,
    pausedMs: 0,
  };
  if (
    !ts.isRunning ||
    path.length < 1 ||
    (oracle === null && path.length < 2)
  ) {
    return drag;
  }
  const cfg = GastonConfig;
  const half = Config.tsumWidth / 2;
  const base = oracle !== null ? gastonFloorRead(ts, oracle.board) : null;
  const from = Date.now();
  drag.startedAt = from;
  const dwellMs = GastonConfig.dwellMs;
  const head = gastonToScreen(ts, path[0]);
  tapDown(head.x, head.y, cfg.grabMs);
  let finger = head;
  let down = true;
  try {
    moveTo(head.x, head.y, dwellMs);
    if (oracle !== null && base !== null) {
      const rest = cfg.paintMs - cfg.grabMs - dwellMs;
      if (rest > 0) {
        ts.sleep(rest);
      }
      const now = gastonFloorRead(ts, oracle.board);
      const gastons = [];
      const rises = [];
      const all = [];
      for (let k = 0; k < now.length; k++) {
        const rise = now[k] - base[k];
        all.push(rise);
        if (oracle.board[k] === path[0]) {
          continue;
        }
        if (rise >= cfg.paintRise) {
          gastons.push(oracle.board[k]);
          rises.push(rise);
        } else {
          drag.leftovers.push({
            x: oracle.board[k].x + half,
            y: oracle.board[k].y + half,
          });
        }
      }
      drag.gastons = gastons;
      drag.rise = skillMedian(rises.length > 0 ? rises : all);
      drag.rises = all;
      const stray = gastons.length + 1 < oracle.strayBelow;
      const planned =
        !stray && gastons.length + 1 >= cfg.minChain
          ? oracle.plan(path[0], gastons)
          : null;
      if (planned === null) {
        drag.dead = gastons.length + 1 < cfg.minChain;
        drag.stray = stray && !drag.dead;
        if (drag.dead) {
          drag.leftovers = [];
        }
        drag.releasedAt = Date.now();
        down = false;
        tapUp(head.x, head.y, cfg.releaseMs);
        drag.ms = Date.now() - from;
        return drag;
      }
      path = planned;
    }
    const perHop = dwellMs + cfg.hopOverMs;
    const sl = slot(Date.now());
    drag.slotEnd = sl.end;
    drag.closing = sl.closing;
    if (sl.closing) {
      const fits =
        Math.floor((sl.end - Date.now() - cfg.coinSettleMs) / perHop) + 1;
      const keep = Math.max(fits, cfg.closeChainMax);
      if (keep < path.length) {
        drag.trimmed = path.length - keep;
        path = path.slice(0, keep);
      }
    }
    let until = sl.end;
    let pauseAt = sl.closing && sl.end > Date.now() ? sl.end : 0;
    drag.path = path;
    const pts = [head];
    for (let i = 1; i < path.length; i++) {
      pts.push(gastonToScreen(ts, path[i]));
    }
    let hops = 0;
    let settled = 0;
    const hop = function (b) {
      moveTo(pts[b].x, pts[b].y, dwellMs);
      finger = pts[b];
      hops++;
    };
    const replan = function (back, skip) {
      if (oracle === null || drag.gastons === null) {
        return null;
      }
      const out = path.slice(0, skip + 1);
      const reach = cfg.replanFirstHop * Config.tsumWidth;
      for (let t = 0; t < 3; t++) {
        const left = drag.gastons.filter(function (g) {
          return out.indexOf(g) < 0;
        });
        const next = oracle.plan(path[back], left);
        if (next === null || next.length < 2) {
          return null;
        }
        const dx = next[1].x - next[0].x;
        const dy = next[1].y - next[0].y;
        if (dx * dx + dy * dy <= reach * reach) {
          return next;
        }
        out.push(next[1]);
      }
      return null;
    };
    let tail = pts.length - 1;
    let lastBack = -1;
    let lastCount = null;
    const hopsFrom = Date.now();
    let i = 1;
    while (i <= tail) {
      if (pauseAt > 0 && Date.now() + perHop > pauseAt) {
        drag.pausedMs = gastonAwaitClose(ts, closeAt, holdUntil);
        pauseAt = 0;
      }
      if (
        !sl.closing &&
        i >= cfg.cancelMinChain &&
        !holds(Date.now(), tail + 1)
      ) {
        const hopMs = Math.max(
          dwellMs,
          (Date.now() - hopsFrom) / Math.max(1, hops),
        );
        if (Date.now() + hopMs > until) {
          drag.trimmed += tail - i + 1;
          tail = i - 1;
          path = path.slice(0, i);
          pts.length = i;
          drag.path = path;
          break;
        }
      }
      hop(i);
      const end = i === tail;
      const spare = drag.rewinds.length < cfg.maxRewinds;
      const quick = end && !drag.closing && !holds(Date.now(), path.length);
      if (cfg.rewind && (end ? !quick : spare && i % cfg.checkEvery === 0)) {
        if (end) {
          ts.sleep(cfg.coinSettleMs);
          settled += cfg.coinSettleMs;
        }
        let back = gastonStalled(ts, path, i, end, drag);
        let count = null;
        if (back >= 0 && spare) {
          count = chainCounterRead(
            ts,
            chainRouteCentres(path.slice(0, i + 1)),
          ).value;
          drag.stallCounts.push(count !== null ? count : -1);
          if (count !== null && count >= i + 1 - cfg.countSlack) {
            back = -1;
            drag.countKept++;
          } else if (count !== null && count - 1 > back && count - 1 < i) {
            back = count - 1;
          }
        }
        if (back >= 0 && spare) {
          const again = lastBack >= 0 && back <= lastBack + 1;
          lastBack = back;
          const to = back > 0 ? back - 1 : 0;
          const next =
            to > 0 || again ? replan(to, again ? back + 1 : back) : null;
          const late =
            Date.now() < closeAt &&
            Date.now() + 2 * (i - to) * perHop > closeAt - cfg.closeLeadMs;
          const linked = count !== null ? Math.max(count, back + 1) : back + 1;
          const room = sl.last
            ? until + cfg.rewindGraceMs - Date.now() >= cfg.lastRewindRoomMs
            : until - Date.now() >= cfg.firstRewindRoomMs;
          const settle =
            !sl.closing &&
            (drag.rewinds.length > 0 || (linked >= cfg.stopFrom && !room));
          const flat =
            sl.closing &&
            count !== null &&
            lastCount !== null &&
            count <= lastCount;
          if (count !== null) {
            lastCount = count;
          }
          if (late || settle || flat || (again && next === null)) {
            drag.rewinds.push([i, back, 0]);
            drag.planned = path;
            path = path.slice(0, back + 1);
            drag.path = path;
            break;
          }
          if (
            linked <= cfg.restartBelow &&
            drag.rewinds.length === 0 &&
            tail - cfg.restartSkip + 1 >= cfg.minChain
          ) {
            drag.rewinds.push([i, -1]);
            down = false;
            tapUp(finger.x, finger.y, cfg.releaseMs);
            path = path.slice(cfg.restartSkip, tail + 1).reverse();
            pts.length = 0;
            for (let k = 0; k < path.length; k++) {
              pts.push(gastonToScreen(ts, path[k]));
            }
            tail = pts.length - 1;
            drag.path = path;
            finger = pts[0];
            tapDown(finger.x, finger.y, cfg.grabMs);
            down = true;
            moveTo(finger.x, finger.y, dwellMs);
            settled += cfg.releaseMs + cfg.grabMs + dwellMs;
            lastBack = -1;
            lastCount = null;
            i = 1;
            continue;
          }
          for (let k = i - 1; k >= to; k--) {
            hop(k);
          }
          if (next !== null) {
            drag.rewinds.push([i, to, next.length - 1]);
            path = path.slice(0, to).concat(next);
            pts.length = to + 1;
            for (let k = 1; k < next.length; k++) {
              pts.push(gastonToScreen(ts, next[k]));
            }
            tail = pts.length - 1;
            drag.path = path;
          } else {
            drag.rewinds.push([i, to]);
          }
          if (!sl.closing && sl.last) {
            until = sl.end + cfg.rewindGraceMs;
          }
          i = to + 1;
          continue;
        }
      }
      i++;
    }
    const headAt = Date.now();
    const route = chainRouteCentres(path);
    if (drag.closing || holds(headAt, path.length)) {
      ts.sleep(ChainCounterConfig.settleMs);
      drag.count = chainCounterRead(ts, route);
      drag.held = true;
      while (ts.isRunning && Date.now() < holdUntil) {
        if (gastonAntlers.onAt > 0) {
          gastonWatchAntlers(ts);
          if (
            gastonAntlers.up === 0 &&
            Date.now() >= gastonAntlers.offAt + cfg.antlerReleaseMs &&
            Date.now() >= closeAt - cfg.antlerEarlyMs
          ) {
            break;
          }
        }
        ts.sleep(Math.min(cfg.holdSliceMs, holdUntil - Date.now()));
      }
      drag.countLate = chainCounterRead(ts, route);
      drag.heldMs = Date.now() - headAt;
    }
    drag.releasedAt = Date.now();
    down = false;
    tapUp(finger.x, finger.y, cfg.releaseMs);
    drag.ms = Date.now() - from - drag.heldMs;
    const slept =
      cfg.grabMs +
      dwellMs * (hops + 1) +
      cfg.releaseMs +
      settled +
      (oracle !== null ? Math.max(0, cfg.paintMs - cfg.grabMs - dwellMs) : 0) +
      (drag.count !== null ? ChainCounterConfig.settleMs + drag.count.ms : 0);
    drag.overMs = Math.max(0, drag.ms - slept);
    return drag;
  } catch (e) {
    if (down) {
      tapUp(finger.x, finger.y, cfg.releaseMs);
    }
    throw e;
  }
}
function gastonCancelBubble(ts, path, all, check) {
  const out = { tapped: 0, soft: 0, fresh: 0, confirmed: null, cleared: 0 };
  if (!ts.isRunning) {
    return out;
  }
  const match = Config.tsumWidth * GastonConfig.bubbleMatch;
  const tapped = [];
  for (let t = 0; t < 2; t++) {
    let tier;
    if (t === 0) {
      tier = all;
    } else {
      if (!check || !ts.isRunning) {
        break;
      }
      tier = gastonTappableBubbles(gastonBubbles(ts)).filter(function (b) {
        return !gastonBubbleNear(b, tapped, match);
      });
    }
    if (tier.length === 0) {
      continue;
    }
    const before = check ? gastonCountTsums(ts) : -1;
    const went = gastonTapBubbles(ts, path, tier);
    for (let k = 0; k < tier.length; k++) {
      tapped.push(tier[k]);
    }
    out.tapped += went.length;
    for (let k = 0; k < went.length; k++) {
      if (went[k].soft) {
        out.soft++;
      }
    }
    if (t === 1) {
      out.fresh += went.length;
    }
    if (before < 0) {
      break;
    }
    const drop = before - gastonAwaitDrop(ts, before);
    out.cleared = Math.max(out.cleared, drop);
    out.confirmed = drop >= GastonConfig.cancelDrop;
    if (out.confirmed) {
      break;
    }
  }
  ts.gameBubbles = [];
  return out;
}
function gastonAwaitDrop(ts, before) {
  const cfg = GastonConfig;
  const until = Date.now() + cfg.cancelCheckMs;
  let low = before;
  while (ts.isRunning && Date.now() < until && before - low < cfg.cancelDrop) {
    ts.sleep(cfg.cancelPollMs);
    low = Math.min(low, gastonCountTsums(ts));
  }
  return low;
}
function gastonTapBubbles(ts, path, bubbles) {
  const far = [];
  for (let b = 0; b < bubbles.length; b++) {
    let nearest = path.length > 0 ? Infinity : 0;
    for (let i = 0; i < path.length; i++) {
      const dx = bubbles[b].x - (path[i].x + Config.tsumWidth / 2);
      const dy = bubbles[b].y - (path[i].y + Config.tsumWidth / 2);
      const d = dx * dx + dy * dy;
      if (d < nearest) {
        nearest = d;
      }
    }
    far.push({ b: bubbles[b], d: nearest });
  }
  far.sort(function (p, q) {
    return (
      (p.b.soft ? 1 : 0) - (q.b.soft ? 1 : 0) ||
      (q.b.near || 0) - (p.b.near || 0) ||
      q.d - p.d
    );
  });
  const reserve =
    path.length >= GastonConfig.bubbleEarnChain
      ? 0
      : GastonConfig.bubbleReserve;
  if (far.length > 1 && reserve > 0) {
    const mx = ts.playResizeWidth / 2;
    const my = ts.playResizeHeight / 2;
    let keep = -1;
    let out = -1;
    for (let i = 0; i < far.length; i++) {
      const dx = far[i].b.x - mx;
      const dy = far[i].b.y - my;
      const d =
        (far[i].b.soft ? 0 : far[i].b.gold ? 5e8 : 1e9) + dx * dx + dy * dy;
      if (d > out) {
        out = d;
        keep = i;
      }
    }
    far.splice(keep, 1);
  }
  const went = [];
  const blast = GameBubbleConfig.blastReach * Config.tsumWidth;
  for (let i = 0; i < far.length; i++) {
    const x = Math.floor(
      ts.playOffsetX + (far[i].b.x * ts.playWidth) / ts.playResizeWidth,
    );
    const y = Math.floor(
      ts.playOffsetY + (far[i].b.y * ts.playHeight) / ts.playResizeHeight,
    );
    tap(x, y, GastonConfig.cancelTapMs);
    went.push(far[i].b);
    gastonForgetBubble(far[i].b);
    const reach = far[i].b.r + blast;
    gastonCarry = gastonCarry.filter(function (p) {
      const dx = p.x - far[i].b.x;
      const dy = p.y - far[i].b.y;
      return dx * dx + dy * dy > reach * reach;
    });
  }
  return went;
}
function gastonClearLeftovers(ts, until) {
  const cfg = GastonConfig;
  const board = ts.scanBoardQuick();
  const bubbles = gastonBubbles(ts, board);
  const gastons = gastonGastons(ts, board);
  gastonBubbleWorth(bubbles, board, gastons);
  const left = gastonLeftovers(board, gastons).length;
  const chains =
    cfg.mixedChainMs > 0
      ? gastonMixedChains(
          ts,
          board,
          bubbles,
          [],
          gastons,
          Math.min(until, Date.now() + cfg.mixedChainMs),
        )
      : [];
  let tsums = 0;
  let longest = 0;
  for (let k = 0; k < chains.length; k++) {
    tsums += chains[k];
    longest = Math.max(longest, chains[k]);
  }
  const tapped =
    bubbles.length >= cfg.surplusBubbles ||
    (bubbles.length > 0 && tsums >= cfg.cancelMinChain)
      ? gastonTapBubbles(ts, [], bubbles).length
      : 0;
  ts.gameBubbles = [];
  logInfo("skill.gaston.clear", {
    read: board.length,
    gaston: gastons.length,
    leftovers: left,
    chains,
    bubbles: bubbles.length,
    tapped,
  });
  return { chains, tsums, longest, tapped };
}
function gastonCrossesBubble(path, bubbles) {
  const half = Config.tsumWidth / 2;
  for (let i = 1; i < path.length; i++) {
    const a = { x: path[i - 1].x + half, y: path[i - 1].y + half };
    const b = { x: path[i].x + half, y: path[i].y + half };
    for (let k = 0; k < bubbles.length; k++) {
      if (gastonSegmentNear(a, b, bubbles[k], bubbles[k].r * bubbles[k].r)) {
        return true;
      }
    }
  }
  return false;
}
function gastonDrawPlain(ts, path) {
  const cfg = GastonConfig;
  const dwellMs = GastonConfig.dwellMs;
  let p = gastonToScreen(ts, path[0]);
  tapDown(p.x, p.y, cfg.grabMs);
  moveTo(p.x, p.y, dwellMs);
  for (let i = 1; i < path.length; i++) {
    p = gastonToScreen(ts, path[i]);
    moveTo(p.x, p.y, dwellMs);
  }
  tapUp(p.x, p.y, cfg.releaseMs);
}
function gastonMixedChains(ts, board, bubbles, drawn, gastons, until, used) {
  const cfg = GastonConfig;
  const out = [];
  const free = gastonFreeBoard(board, bubbles, cfg.hudBand).filter(
    function (p) {
      return drawn.indexOf(p) < 0 && gastons.indexOf(p) < 0;
    },
  );
  const paths = calculatePaths(free, -1, false, 0);
  const bottom = function (path) {
    let y = -Infinity;
    for (let k = 0; k < path.length; k++) {
      y = Math.max(y, path[k].y);
    }
    return y;
  };
  paths.sort(function (a, b) {
    return bottom(a) - bottom(b);
  });
  const half = Config.tsumWidth / 2;
  const match = Config.tsumWidth * cfg.carryMatch;
  for (let i = 0; i < paths.length; i++) {
    if (!ts.isRunning || Date.now() >= until) {
      break;
    }
    const path = paths[i];
    if (
      Date.now() + gastonDragEstimate(path.length) > until ||
      gastonCrossesBubble(path, bubbles)
    ) {
      continue;
    }
    gastonDrawPlain(ts, path);
    out.push(path.length);
    if (used) {
      for (let k = 0; k < path.length; k++) {
        used.push(path[k]);
      }
    }
    gastonCarry = gastonCarry.filter(function (c) {
      for (let k = 0; k < path.length; k++) {
        const dx = c.x - (path[k].x + half);
        const dy = c.y - (path[k].y + half);
        if (dx * dx + dy * dy < match * match) {
          return false;
        }
      }
      return true;
    });
  }
  return out;
}
function gastonPaintedLeftovers(ts, board, bubbles, skip, until, closeAt) {
  const cfg = GastonConfig;
  const out = [];
  const reach = Config.tsumWidth * cfg.hopReach;
  let left = gastonFreeBoard(board, bubbles, cfg.hudBand).filter(function (p) {
    return skip.indexOf(p) < 0;
  });
  const oracle = {
    board,
    plan: function (head, found) {
      return gastonChainFrom(
        head,
        gastonFreeBoard(found, bubbles, cfg.paintedHudBand),
        bubbles,
      );
    },
    strayBelow: 0,
  };
  const slot = function () {
    return { end: until, closing: false, last: false };
  };
  const never = function () {
    return false;
  };
  for (let t = 0; t < cfg.convertReads && left.length >= cfg.minChain; t++) {
    if (
      !ts.isRunning ||
      Date.now() + cfg.paintMs + gastonDragEstimate(cfg.minChain) > until
    ) {
      break;
    }
    let head = null;
    let best = -1;
    for (let i = 0; i < left.length; i++) {
      let n = 0;
      for (let j = 0; j < left.length; j++) {
        const dx = left[j].x - left[i].x;
        const dy = left[j].y - left[i].y;
        if (i !== j && dx * dx + dy * dy <= reach * reach) {
          n++;
        }
      }
      if (n > best || (n === best && head !== null && left[i].y > head.y)) {
        best = n;
        head = left[i];
      }
    }
    if (head === null || best < cfg.minChain - 1) {
      break;
    }
    const drag = gastonLinkChain(ts, [head], never, 0, closeAt, slot, oracle);
    if (drag.path.length > 0) {
      out.push(drag.path.length);
    }
    const gone = [head];
    if (drag.gastons !== null) {
      for (let k = 0; k < drag.gastons.length; k++) {
        gone.push(drag.gastons[k]);
      }
    }
    left = left.filter(function (p) {
      return gone.indexOf(p) < 0;
    });
  }
  return out;
}
function gastonCarryOut(board) {
  const half = Config.tsumWidth / 2;
  const match = Config.tsumWidth * GastonConfig.carryMatch;
  const matchSq = match * match;
  const kept = [];
  for (let i = 0; i < board.length; i++) {
    const cx = board[i].x + half;
    const cy = board[i].y + half;
    let leftover = false;
    for (let k = 0; k < gastonCarry.length; k++) {
      const dx = gastonCarry[k].x - cx;
      const dy = gastonCarry[k].y - cy;
      if (dx * dx + dy * dy < matchSq) {
        leftover = true;
        break;
      }
    }
    if (!leftover) {
      kept.push(board[i]);
    }
  }
  return { kept, left: board.length - kept.length };
}
function gastonAwaitClose(ts, closeAt, until) {
  const cfg = GastonConfig;
  const from = Date.now();
  while (ts.isRunning && Date.now() < until) {
    if (gastonAntlers.onAt > 0) {
      gastonWatchAntlers(ts);
      if (
        gastonAntlers.up === 0 &&
        Date.now() >= gastonAntlers.offAt + cfg.antlerReleaseMs &&
        Date.now() >= closeAt - cfg.antlerEarlyMs
      ) {
        break;
      }
    }
    ts.sleep(Math.min(cfg.holdSliceMs, until - Date.now()));
  }
  return Date.now() - from;
}
function gastonPass(
  ts,
  refillBy,
  passesLeft,
  holdUntil,
  closeAt,
  fullBoard,
  paintUntil,
  convert,
) {
  const cfg = GastonConfig;
  const enteredAt = Date.now();
  if (gastonRoundOver()) {
    return {
      chain: 0,
      registered: null,
      registeredLate: null,
      cancelled: 0,
      confirmed: null,
      extra: 0,
      popMs: 0,
      held: false,
      heldMs: 0,
      releasedAt: 0,
      headAt: 0,
      read: 0,
      biggest: 0,
      overMs: 0,
      dead: 0,
      blank: 0,
      onBoard: false,
    };
  }
  const late =
    passesLeft === 0 &&
    Date.now() + cfg.paintMs + gastonDragEstimate(1) >
      closeAt - cfg.closeLeadMs;
  const closeWaitMs = late ? gastonAwaitClose(ts, closeAt, holdUntil) : 0;
  const lastRelease =
    closeAt + cfg.antlerReleaseMs - gastonCycleMs + cfg.closeSlackMs;
  const slot = function (now) {
    for (let k = passesLeft; k >= 1; k--) {
      const end =
        now + (lastRelease - now - (k - 1) * (gastonCycleMs + cfg.paintMs)) / k;
      if (
        end - now >=
        cfg.coinSettleMs + gastonDragEstimate(cfg.cancelMinChain)
      ) {
        return { end, closing: false, last: k === 1 };
      }
    }
    return {
      end: late ? 0 : closeAt - cfg.closeLeadMs,
      closing: true,
      last: false,
    };
  };
  gastonWatchAntlers(ts);
  const avoid = [];
  let lifted = 0;
  let blank = 0;
  for (;;) {
    let board = ts.scanBoardQuick();
    let rescans = 0;
    const retryUntil = Date.now() + cfg.flashRetryMs;
    while (
      fullBoard &&
      board.length < cfg.enoughTsums - cfg.countNoise &&
      ts.isRunning &&
      Date.now() < retryUntil
    ) {
      ts.sleep(cfg.pollMs);
      board = ts.scanBoardQuick();
      rescans++;
    }
    const bubbles = gastonBubbles(ts, board);
    const biggest = gastonBiggestCluster(board);
    const gastons = gastonGastons(ts, board);
    gastonBubbleWorth(bubbles, board, gastons);
    const carry = gastonCarryRead ? gastonCarryOut(gastons) : null;
    let source = carry !== null ? carry.kept : gastons;
    let origin = carry !== null ? "carry" : "cluster";
    let free = gastonFreeBoard(source, bubbles, cfg.hudBand);
    for (let k = 0; k < avoid.length; k++) {
      free = gastonWithout(free, avoid[k]);
    }
    let path = gastonOrient(
      gastonChain(free, bubbles),
      gastonLeftovers(board, source),
    );
    let starved = false;
    if (!path && carry !== null) {
      starved = true;
      gastonCarryRead = false;
      source = gastons;
      origin = "cluster";
      free = gastonFreeBoard(source, bubbles, cfg.hudBand);
      for (let k = 0; k < avoid.length; k++) {
        free = gastonWithout(free, avoid[k]);
      }
      path = gastonOrient(
        gastonChain(free, bubbles),
        gastonLeftovers(board, source),
      );
    }
    const bubbleAt = [];
    const near = [];
    let softBubbles = 0;
    let bandBubbles = 0;
    let goldBubbles = 0;
    for (let b = 0; b < bubbles.length; b++) {
      bubbleAt.push(Math.round(bubbles[b].x), Math.round(bubbles[b].y));
      near.push(bubbles[b].near || 0);
      if (bubbles[b].soft) {
        softBubbles++;
      }
      if (bubbles[b].band) {
        bandBubbles++;
      }
      if (bubbles[b].gold) {
        goldBubbles++;
      }
    }
    if (!path) {
      logInfo("skill.gaston.pass", {
        chain: 0,
        read: board.length,
        rescans,
        gaston: gastons.length,
        source: origin,
        carried: carry !== null ? carry.left : 0,
        starved,
        cut: source.length - free.length,
        bubbles: bubbles.length,
        band: bandBubbles,
        gold: goldBubbles,
        soft: softBubbles,
        bubbleAt,
        near,
        retry: lifted,
      });
      return {
        chain: 0,
        registered: null,
        registeredLate: null,
        cancelled: 0,
        confirmed: null,
        extra: 0,
        popMs: 0,
        held: false,
        heldMs: 0,
        releasedAt: 0,
        headAt: 0,
        read: board.length,
        biggest,
        overMs: 0,
        dead: lifted,
        blank,
        onBoard: true,
      };
    }
    const oracle =
      paintUntil > 0 && (Date.now() < paintUntil || late)
        ? {
            board,
            plan: function (head, found) {
              return gastonChainFrom(
                head,
                gastonFreeBoard(found, bubbles, cfg.paintedHudBand),
                bubbles,
              );
            },
            strayBelow:
              lifted < cfg.deadRetries
                ? Math.min(cfg.strayPaint, Math.floor(gastons.length / 2))
                : 0,
          }
        : null;
    const holds = function (headAt, chain) {
      if (passesLeft === 0 || headAt >= refillBy - cfg.noCancelTailMs) {
        return true;
      }
      return (
        bubbles.length === 0 &&
        headAt + chain * cfg.popPerTsumMs + cfg.popTailMs >= refillBy
      );
    };
    const drag = gastonLinkChain(
      ts,
      path,
      holds,
      holdUntil,
      closeAt,
      slot,
      oracle,
    );
    if (drag.gastons !== null && !drag.dead && !drag.stray) {
      gastonCarry = drag.leftovers;
      gastonCarryRead = true;
    }
    const released = !drag.held && drag.path.length > 0;
    const his = drag.gastons !== null ? drag.gastons : source;
    const mixed =
      released &&
      cfg.mixedChainMs > 0 &&
      (convert ||
        drag.path.length + drag.trimmed < cfg.mixedBelow ||
        gastonLeftovers(board, his).filter(function (p) {
          return drag.path.indexOf(p) < 0;
        }).length >= cfg.mixedFrom);
    const mixedUntil = convert
      ? Math.min(
          drag.releasedAt + cfg.convertChainMs,
          refillBy - cfg.noCancelTailMs,
        )
      : Math.min(
          drag.releasedAt + cfg.mixedChainMs,
          refillBy - cfg.noCancelTailMs,
          drag.slotEnd,
        );
    const used = [];
    const extra = mixed
      ? gastonMixedChains(ts, board, bubbles, drag.path, his, mixedUntil, used)
      : [];
    if (convert && released) {
      const more = gastonPaintedLeftovers(
        ts,
        board,
        bubbles,
        his.concat(drag.path, used),
        mixedUntil,
        closeAt,
      );
      for (let k = 0; k < more.length; k++) {
        extra.push(more[k]);
      }
    }
    const extraAt = Date.now() - drag.releasedAt;
    let popMs = drag.path.length * cfg.popPerTsumMs;
    for (let k = 0; k < extra.length; k++) {
      popMs = Math.max(popMs, extraAt + extra[k] * cfg.popPerTsumMs);
    }
    let drawnTsums = drag.path.length;
    for (let k = 0; k < extra.length; k++) {
      drawnTsums += extra[k];
    }
    const spared =
      released &&
      drawnTsums < cfg.cancelMinChain &&
      bubbles.length < cfg.surplusBubbles;
    const cancel =
      released && !spared
        ? gastonCancelBubble(
            ts,
            drag.path,
            bubbles,
            drawnTsums >= cfg.cancelCheckMin,
          )
        : { tapped: 0, soft: 0, fresh: 0, confirmed: null, cleared: 0 };
    const cancelled = cancel.tapped;
    const flat = [];
    for (let i = 0; i < board.length; i++) {
      flat.push(
        Math.round(board[i].x + Config.tsumWidth / 2),
        Math.round(board[i].y + Config.tsumWidth / 2),
      );
    }
    const route = [];
    const routed = drag.planned !== null ? drag.planned : drag.path;
    for (let i = 0; i < routed.length; i++) {
      route.push(board.indexOf(routed[i]));
    }
    const fields = {
      chain: drag.path.length,
      read: board.length,
      rescans,
      gaston: gastons.length,
      registered: drag.count !== null ? drag.count.value : null,
      counter: drag.count !== null ? chainCountDetail(drag.count) : null,
      registeredLate: drag.countLate !== null ? drag.countLate.value : null,
      source: origin,
      carried: carry !== null ? carry.left : 0,
      starved,
      cut: source.length - free.length,
      bubbles: bubbles.length,
      band: bandBubbles,
      gold: goldBubbles,
      soft: softBubbles,
      held: drag.held,
      heldMs: drag.heldMs,
      cancelled,
      confirmed: cancel.confirmed,
      cleared: cancel.cleared,
      softTaps: cancel.soft,
      freshTaps: cancel.fresh,
      spared,
      extra,
      board: flat,
      route,
      bubbleAt,
      near,
      head: board.indexOf(path[0]),
      retry: lifted,
      rise: drag.rise,
      dead: drag.dead,
      stray: drag.stray,
      dragMs: drag.ms,
      overMs: drag.overMs,
      headMs: drag.startedAt - gastonWindowT0,
      releaseMs: drag.releasedAt - gastonWindowT0,
      cycleMs: gastonCycleMs,
      prepMs: drag.startedAt - enteredAt,
      slotMs: drag.slotEnd > 0 ? drag.slotEnd - gastonWindowT0 : 0,
      closing: drag.closing,
      late,
      closeWaitMs,
      pausedMs: drag.pausedMs,
      rewinds: drag.rewinds,
      stallCounts: drag.stallCounts,
      countKept: drag.countKept,
      coins: drag.coins,
      trimmed: drag.trimmed,
    };
    if (drag.gastons !== null) {
      const painted = [];
      for (let i = 0; i < drag.gastons.length; i++) {
        painted.push(board.indexOf(drag.gastons[i]));
      }
      fields.painted = painted;
    }
    if (drag.rises !== null) {
      fields.rises = drag.rises;
    }
    logInfo("skill.gaston.pass", fields);
    if (drag.path.length === 0) {
      lifted++;
      if (drag.dead) {
        blank++;
      }
      if (lifted <= cfg.deadRetries && ts.isRunning) {
        avoid.push({ x: path[0].x, y: path[0].y });
        if (drag.stray && drag.gastons !== null) {
          for (let k = 0; k < drag.gastons.length; k++) {
            avoid.push({ x: drag.gastons[k].x, y: drag.gastons[k].y });
          }
        }
        continue;
      }
    }
    return {
      chain: drag.path.length,
      registered: drag.count !== null ? drag.count.value : null,
      registeredLate: drag.countLate !== null ? drag.countLate.value : null,
      cancelled,
      confirmed: cancel.confirmed,
      extra: extra.length,
      popMs,
      held: drag.held,
      heldMs: drag.heldMs,
      releasedAt: drag.releasedAt,
      headAt: drag.startedAt,
      read: board.length,
      biggest,
      overMs: drag.overMs,
      dead: lifted,
      blank,
      onBoard: true,
    };
  }
}
function gastonWindow(ts, level, t0, charged) {
  const cfg = GastonConfig;
  gastonWindowRound = ts.roundStartedAt;
  gastonWindowUntil = t0 + cfg.openMinMs + cfg.durationMs[level - 1];
  gastonWindowT0 = t0;
  const convert = !charged && cfg.convertChainMs > 0;
  if (gastonCycleRound !== ts.roundStartedAt) {
    gastonCycleRound = ts.roundStartedAt;
    gastonCycleMs = cfg.nextPassMs;
  }
  gastonAntlers.up = 0;
  gastonAntlers.onAt = 0;
  gastonAntlers.offAt = 0;
  const opened = gastonAwaitBoard(
    ts,
    t0 + cfg.openWaitMs,
    t0 + cfg.openFloorMs,
  );
  const openMs = Date.now() - t0;
  const closesAt = Date.now() + cfg.durationMs[level - 1];
  const holdUntil = closesAt + cfg.holdPastCloseMs;
  const shorter = cfg.durationMs[5] - cfg.durationMs[level - 1];
  const upMs = gastonAntlers.onAt - t0;
  const closeAt =
    (upMs >= cfg.antlerUpMs[0] && upMs <= cfg.antlerUpMs[1]
      ? gastonAntlers.onAt + cfg.antlerMs
      : t0 + cfg.tapToCloseMs) - shorter;
  const refillBy = gastonWindowUntil;
  gastonCarry = [];
  gastonCarryRead = false;
  let paintUntil = Math.min(
    closesAt - cfg.paintBlackoutMs,
    closeAt - cfg.closeLeadMs,
  );
  let passes = 0;
  let cancels = 0;
  let popped = 0;
  let missed = 0;
  let extra = 0;
  let overMs = 0;
  let dead = 0;
  let onBoard = true;
  let fullBoard = opened.full;
  let passesLeft = cfg.passesBeforeHold;
  let cycleFrom = 0;
  let clearing = 0;
  let retries = 0;
  let early = null;
  let clearingLate = null;
  let heldMs = 0;
  let releasedAt = 0;
  const drawn = [];
  const registered = [];
  const read = [];
  const biggest = [];
  while (ts.isRunning) {
    const closingPass = passesLeft === 0;
    const pass = gastonPass(
      ts,
      refillBy,
      passesLeft,
      holdUntil,
      closeAt,
      fullBoard,
      paintUntil,
      convert,
    );
    passes++;
    dead += pass.dead;
    if (!pass.onBoard) {
      onBoard = false;
      break;
    }
    if (cycleFrom > 0 && pass.headAt > 0 && !closingPass) {
      gastonCycleMs = Math.round((gastonCycleMs + pass.headAt - cycleFrom) / 2);
    }
    cycleFrom = 0;
    if (pass.chain === 0 && pass.blank > cfg.deadRetries) {
      paintUntil = 0;
    }
    read.push(pass.read);
    biggest.push(pass.biggest);
    if (pass.chain > 0) {
      drawn.push(pass.chain);
      registered.push(pass.registered);
      cancels += pass.cancelled;
      if (pass.confirmed === false) {
        missed++;
      }
      extra += pass.extra;
      overMs += pass.overMs;
      if (pass.held) {
        clearing +=
          pass.registered !== null && pass.registered > 0
            ? pass.registered
            : pass.chain;
        clearingLate = retries === 0 ? pass.registeredLate : null;
        heldMs += pass.heldMs;
        releasedAt = pass.releasedAt;
        if (
          clearing < cfg.gaugeChain &&
          retries < cfg.closeRetries &&
          ts.isRunning
        ) {
          const landed =
            pass.releasedAt + pass.chain * cfg.popPerTsumMs + cfg.popTailMs;
          early = gastonSpamSkill(ts, landed);
          if (early.ready || !early.onBoard) {
            break;
          }
          retries++;
          passesLeft = 0;
          fullBoard = gastonAwaitBoard(
            ts,
            Math.max(Date.now(), landed) + cfg.fillWaitMs,
            landed,
          ).full;
          continue;
        }
        break;
      }
      passesLeft--;
      const fast = pass.cancelled > 0 && pass.confirmed !== false;
      if (fast) {
        cycleFrom = pass.releasedAt;
      }
      const notBefore = Math.max(
        Date.now(),
        pass.releasedAt +
          (fast
            ? cfg.fillMinMs
            : Math.max(cfg.fillMinMs, pass.popMs + cfg.popTailMs)),
      );
      fullBoard = gastonAwaitBoard(
        ts,
        notBefore + cfg.fillWaitMs,
        notBefore,
      ).full;
    } else {
      if (Date.now() >= closesAt + cfg.fillWaitMs) {
        break;
      }
      const lastRefill = refillBy - cfg.noCancelTailMs;
      const clear =
        Date.now() < lastRefill ? gastonClearLeftovers(ts, lastRefill) : null;
      if (clear !== null && (clear.tsums > 0 || clear.tapped > 0)) {
        popped += clear.tapped;
        extra += clear.chains.length;
        const notBefore =
          Date.now() +
          (clear.tapped > 0
            ? cfg.fillMinMs
            : Math.max(
                cfg.fillMinMs,
                clear.longest * cfg.popPerTsumMs + cfg.popTailMs,
              ));
        fullBoard = gastonAwaitBoard(
          ts,
          notBefore + cfg.fillWaitMs,
          notBefore,
        ).full;
      } else {
        ts.sleep(cfg.rescanIdleMs);
        fullBoard = false;
      }
    }
  }
  const chargeFrom = Date.now();
  let charge = { taps: 0, ready: false, onBoard };
  let spamUntil = chargeFrom;
  if (early !== null && (early.ready || !early.onBoard)) {
    charge = early;
  } else if (onBoard && clearing >= cfg.chargeMinChain) {
    const popping =
      clearingLate !== null && clearingLate > 0 && clearingLate < clearing
        ? clearingLate
        : clearing;
    spamUntil = convert
      ? chargeFrom + cfg.gaugeWaitMs
      : Math.max(
          chargeFrom + cfg.chargeMinMs,
          Math.min(
            chargeFrom + cfg.gaugeWaitMs,
            releasedAt + popping * cfg.popPerTsumMs + cfg.chargeTailMs,
          ),
        );
    charge = gastonSpamSkill(ts, spamUntil);
  }
  const firedAt = charge.ready ? Date.now() : 0;
  logInfo("skill.gaston.done", {
    skillLevel: level,
    windowMs: cfg.durationMs[level - 1],
    openMs,
    openTsums: opened.peak,
    passes,
    chains: drawn,
    registered,
    read,
    biggest,
    cancels,
    popped,
    missed,
    extra,
    overMs,
    dead,
    heldMs,
    closeRetries: retries,
    convert,
    releaseLeadMs:
      clearing > 0
        ? releasedAt -
          (gastonAntlers.offAt > t0 ? gastonAntlers.offAt : closesAt)
        : 0,
    antlersOnMs: gastonAntlers.onAt > t0 ? gastonAntlers.onAt - t0 : 0,
    antlersOffMs: gastonAntlers.offAt > t0 ? gastonAntlers.offAt - t0 : 0,
    closeAtMs: closeAt - t0,
    spamTaps: charge.ready ? charge.taps : charge.taps > 0 ? -1 : 0,
    spamBudgetMs: spamUntil - chargeFrom,
    chargeMs: Date.now() - chargeFrom,
    ready: charge.ready,
    onBoard: onBoard && charge.onBoard,
    totalMs: Date.now() - t0,
  });
  return firedAt;
}
registerSkill({
  types: ["gaston"],
  claimsBubbles: gastonActivated,
  extraClusterSlots: function (ts) {
    return gastonActivated(ts) ? 4 : 0;
  },
  chainLimits: function (ts) {
    return gastonActivated(ts) ? { maxChain: 0, maxChainsPerScan: 1 } : {};
  },
  readsChainCounter: gastonActivated,
  stillRunning: function (ts) {
    return (
      ts.roundStartedAt !== 0 &&
      gastonWindowRound === ts.roundStartedAt &&
      Date.now() < gastonWindowUntil
    );
  },
  afterActivate: function (ts, _board, activatedAt) {
    const cfg = GastonConfig;
    let t0 = activatedAt || Date.now();
    let charged = false;
    gastonClaimRound = ts.roundStartedAt;
    const level = Math.min(Math.max(ts.skillLevel, 1), cfg.durationMs.length);
    while (ts.isRunning) {
      const firedAt = gastonWindow(ts, level, t0, charged);
      if (firedAt === 0) {
        break;
      }
      charged = true;
      logInfo("skill.use", {
        skill: ts.skillType,
        skillLevel: ts.skillLevel,
        settleMs: 0,
        charged: true,
      });
      ts.holdBubblesAfterSkill(firedAt);
      lorcanaNoteSkillFired();
      ts.tap(Button.gameSkill1);
      ts.sleep(30);
      t0 = firedAt;
    }
    return true;
  },
});
Tsum.prototype.findTouchDevice = function () {
  if (this._touchDevice !== undefined) {
    return this._touchDevice;
  }
  const raw = execute("getevent -lp 2>&1") || "";
  const sections = raw.split(/add device \d+:\s*/);
  let best = null;
  for (let s = 1; s < sections.length; s++) {
    const section = sections[s];
    const firstLineEnd = section.indexOf("\n");
    if (firstLineEnd === -1) {
      continue;
    }
    const path = section.substring(0, firstLineEnd).trim();
    if (path.indexOf("/dev/input/event") !== 0) {
      continue;
    }
    if (section.indexOf("ABS_MT_POSITION_X") === -1) {
      continue;
    }
    let xMax = 0,
      yMax = 0;
    const xm = section.match(/ABS_MT_POSITION_X[^\n]*max\s+(\d+)/);
    const ym = section.match(/ABS_MT_POSITION_Y[^\n]*max\s+(\d+)/);
    if (xm) {
      xMax = parseInt(xm[1], 10);
    }
    if (ym) {
      yMax = parseInt(ym[1], 10);
    }
    best = { path, xMax, yMax };
    break;
  }
  this._touchDevice = best;
  if (best) {
    logInfo("assist.touchDevice", "Click Assist found the touch input device", {
      device: best.path,
      xMax: best.xMax,
      yMax: best.yMax,
    });
  } else {
    logError(
      "assist.noTouchDevice",
      "Click Assist could not locate the touch input device",
    );
  }
  return best;
};
Tsum.prototype.pollTouchDown = function (timeoutSec) {
  const device = this.findTouchDevice();
  if (!device) {
    return null;
  }
  const cmd =
    "timeout " +
    timeoutSec +
    " getevent -lc 12 " +
    device.path +
    " 2>/dev/null";
  const raw = execute(cmd) || "";
  if (raw.length === 0) {
    return null;
  }
  const lines = raw.split("\n");
  let lastX = null,
    lastY = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if ((m = line.match(/ABS_MT_POSITION_X\s+([0-9a-fA-F]+)/))) {
      lastX = parseInt(m[1], 16);
    } else if ((m = line.match(/ABS_MT_POSITION_Y\s+([0-9a-fA-F]+)/))) {
      lastY = parseInt(m[1], 16);
    }
  }
  if (lastX === null || lastY === null) {
    return null;
  }
  let screenX = lastX;
  let screenY = lastY;
  if (device.xMax > 0 && device.xMax !== this.originScreenWidth) {
    screenX = (lastX * this.originScreenWidth) / device.xMax;
  }
  if (device.yMax > 0 && device.yMax !== this.originScreenHeight) {
    screenY = (lastY * this.originScreenHeight) / device.yMax;
  }
  return { x: screenX, y: screenY };
};
Tsum.prototype.taskClickAssist = function () {
  logInfo("assist.gameStart", "Click Assist: game start", {
    roundId: logBeginRound(),
  });
  gPages.navigate("GamePlaying");
  logInfo(
    "assist.ready",
    "Click Assist ready -- tap a tsum to connect its chain",
  );
  this.runTimes = 0;
  this.myTsumColor = null;
  this.myTsumIdx = -1;
  const pageCheckEvery = 5;
  let sinceLastPageCheck = 0;
  let lastActTime = 0;
  while (this.isRunning) {
    const touch = this.pollTouchDown(1);
    if (touch === null) {
      sinceLastPageCheck++;
      if (sinceLastPageCheck >= pageCheckEvery) {
        sinceLastPageCheck = 0;
        let page = gPages.detect(1, 1500);
        if (page !== "GamePlaying" && page !== "GamePause") {
          this.sleep(500);
          page = gPages.detect(1, 1500);
          if (page !== "GamePlaying" && page !== "GamePause") {
            logInfo("play.gameOver");
            break;
          }
        }
      }
      continue;
    }
    sinceLastPageCheck = 0;
    const now = Date.now();
    if (now - lastActTime < 600) {
      continue;
    }
    const inPlay =
      touch.x >= this.playOffsetX &&
      touch.x < this.playOffsetX + this.playWidth &&
      touch.y >= this.playOffsetY &&
      touch.y < this.playOffsetY + this.playHeight;
    if (!inPlay) {
      logDebug("assist.tapOutside", { x: touch.x, y: touch.y });
      continue;
    }
    const boardX =
      ((touch.x - this.playOffsetX) * this.playResizeWidth) / this.playWidth -
      Config.tsumWidth / 2;
    const boardY =
      ((touch.y - this.playOffsetY) * this.playResizeHeight) / this.playHeight -
      Config.tsumWidth / 2;
    this.sleep(120);
    const board = this.scanBoardQuick();
    if (board == null) {
      break;
    }
    const chain = findChainAtTouch(board, boardX, boardY);
    if (chain && chain.length >= 3) {
      logInfo("assist.linking", "Click Assist linking a chain", {
        chainLength: chain.length,
      });
      this.linkTsums(chain);
      lastActTime = Date.now();
      this.sleep(400);
    } else {
      logDebug("assist.noChain", {
        boardX: +boardX.toFixed(1),
        boardY: +boardY.toFixed(1),
      });
    }
    this.runTimes++;
  }
};
const DialogScanWidth = 540;
const DialogPositiveText =
  /^(permit|allow|ok|yes|agree|accept|continue|許可|許可する|同意|同意する|はい|確定|確認|允許|允许|확인)$/i;
const DialogNegativeText =
  /(refuse|deny|cancel|exit|quit|later|拒否|拒绝|拒絕|取消|いいえ|終了|취소)/i;
function isDialogPanelColor(c) {
  if (c === undefined || c === null) {
    return false;
  }
  const max = Math.max(c.r, c.g, c.b);
  const min = Math.min(c.r, c.g, c.b);
  return min >= 200 && max - min <= 28;
}
function isDialogAccentColor(c) {
  if (c === undefined || c === null) {
    return false;
  }
  return Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) >= 30;
}
Tsum.prototype.dialogScreenshot = function (sw, sh) {
  return getScreenshotModify(
    0,
    0,
    this.originScreenWidth,
    this.originScreenHeight,
    sw,
    sh,
    100,
  );
};
Tsum.prototype.findSystemDialog = function () {
  const scale = Math.max(1, this.originScreenWidth / DialogScanWidth);
  const sw = Math.floor(this.originScreenWidth / scale);
  const sh = Math.floor(this.originScreenHeight / scale);
  const img = this.dialogScreenshot(sw, sh);
  try {
    const probes = [
      Math.floor(sw * 0.35),
      Math.floor(sw * 0.5),
      Math.floor(sw * 0.65),
    ];
    const yStep = 2;
    const gapTol = Math.max(6, Math.round(sh * 0.04));
    let top = -1,
      bottom = -1,
      rows = 0;
    let curTop = -1,
      curRows = 0,
      lastHit = -1;
    for (let y = 0; y < sh; y += yStep) {
      let lit = 0;
      for (let i = 0; i < probes.length; i++) {
        if (isDialogPanelColor(getImageColor(img, probes[i], y))) {
          lit++;
        }
      }
      if (lit >= 2) {
        if (curTop < 0) {
          curTop = y;
          curRows = 0;
        }
        lastHit = y;
        curRows++;
      } else if (curTop >= 0 && y - lastHit > gapTol) {
        if (curRows > rows) {
          rows = curRows;
          top = curTop;
          bottom = lastHit;
        }
        curTop = -1;
      }
    }
    if (curTop >= 0 && curRows > rows) {
      rows = curRows;
      top = curTop;
      bottom = lastHit;
    }
    if (top < 0) {
      return null;
    }
    const height = bottom - top;
    if (top <= yStep || bottom >= sh - 1 - yStep) {
      return null;
    }
    if (height < sh * 0.06 || height > sh * 0.8) {
      return null;
    }
    if (rows * yStep < height * 0.55) {
      return null;
    }
    const xGap = Math.max(4, Math.round(sw * 0.02));
    const edges = [
      top + Math.max(2, Math.round(height * 0.06)),
      top + Math.max(3, Math.round(height * 0.15)),
      bottom - Math.max(2, Math.round(height * 0.03)),
    ];
    let left = -1,
      right = -1;
    for (let e = 0; e < edges.length; e++) {
      let curLeft = -1,
        lastX = -1;
      for (let x = 0; x < sw; x += 2) {
        if (isDialogPanelColor(getImageColor(img, x, edges[e]))) {
          if (curLeft < 0) {
            curLeft = x;
          }
          lastX = x;
        } else if (curLeft >= 0 && x - lastX > xGap) {
          if (lastX - curLeft > right - left) {
            left = curLeft;
            right = lastX;
          }
          curLeft = -1;
        }
      }
      if (curLeft >= 0 && lastX - curLeft > right - left) {
        left = curLeft;
        right = lastX;
      }
    }
    if (left < 0 || right - left < sw * 0.45 || left <= 2 || right >= sw - 3) {
      return null;
    }
    return {
      x0: left,
      y0: top,
      x1: right,
      y1: bottom,
      dx0: Math.round(left * scale),
      dy0: Math.round(top * scale),
      dx1: Math.round(right * scale),
      dy1: Math.round(bottom * scale),
      scale,
      sw,
      sh,
    };
  } finally {
    releaseImage(img);
  }
};
Tsum.prototype.findDialogButton = function (box) {
  const img = this.dialogScreenshot(box.sw, box.sh);
  try {
    const panelW = box.x1 - box.x0;
    const panelH = box.y1 - box.y0;
    const inset = Math.max(3, Math.round(panelW * 0.03));
    const bx0 = box.x0 + inset;
    const bx1 = box.x1 - inset;
    const by1 = box.y1 - Math.max(2, Math.round(panelH * 0.02));
    const by0 = box.y1 - Math.max(10, Math.round(panelH * 0.32));
    const xStep = Math.max(2, Math.round(panelW / 120));
    const samples = Math.floor((bx1 - bx0) / xStep) + 1;
    const rowInk = function (y) {
      let ink = 0;
      for (let x = bx0; x <= bx1; x += xStep) {
        if (!isDialogPanelColor(getImageColor(img, x, y))) {
          ink++;
        }
      }
      return ink;
    };
    const isTextRow = function (ink) {
      return ink >= 2 && ink < samples * 0.7;
    };
    let bandBottom = -1;
    for (let y = by1; y >= by0; y -= 2) {
      if (isTextRow(rowInk(y))) {
        bandBottom = y;
        break;
      }
    }
    if (bandBottom < 0) {
      return null;
    }
    const lineH = Math.max(6, Math.round(panelH * 0.08));
    let bandTop = bandBottom;
    let blanks = 0;
    for (
      let y = bandBottom - 2;
      y >= by0 && bandBottom - y <= lineH * 2;
      y -= 2
    ) {
      const ink = rowInk(y);
      if (ink >= samples * 0.7) {
        break;
      }
      if (ink >= 2) {
        bandTop = y;
        blanks = 0;
      } else if (++blanks >= 2) {
        break;
      }
    }
    const accent = [];
    const ink = [];
    for (let y = bandTop; y <= bandBottom; y++) {
      for (let x = bx0; x <= bx1; x += 2) {
        const c = getImageColor(img, x, y);
        if (isDialogPanelColor(c)) {
          continue;
        }
        ink.push(x);
        if (isDialogAccentColor(c)) {
          accent.push(x);
        }
      }
    }
    const hits = accent.length >= 6 ? accent : ink;
    if (hits.length === 0) {
      return null;
    }
    hits.sort(function (a, b) {
      return a - b;
    });
    const gap = Math.max(10, Math.round(panelW * 0.035));
    let clusterMin = hits[0];
    let prev = hits[0];
    for (let i = 1; i < hits.length; i++) {
      if (hits[i] - prev > gap) {
        clusterMin = hits[i];
      }
      prev = hits[i];
    }
    const targetX = Math.max(
      clusterMin,
      prev - Math.max(2, Math.round(panelW * 0.015)),
    );
    const targetY = (bandTop + bandBottom) / 2;
    return {
      x: Math.round((targetX + 0.5) * box.scale),
      y: Math.round((targetY + 0.5) * box.scale),
    };
  } finally {
    releaseImage(img);
  }
};
Tsum.prototype.dumpUiXml = function () {
  if (this._uiDumpFailures >= 2) {
    return "";
  }
  const path = this.storagePath + "/tmp/ui_dump.xml";
  execute("rm -f " + path);
  execute("uiautomator dump " + path);
  const xml = readFile(path);
  if (typeof xml !== "string" || xml.indexOf("<hierarchy") === -1) {
    this._uiDumpFailures = (this._uiDumpFailures || 0) + 1;
    logWarn(
      "dialog.uiDumpUnavailable",
      "uiautomator dump unavailable; using pixels only",
      { failures: this._uiDumpFailures, maxFailures: 2 },
    );
    return "";
  }
  this._uiDumpFailures = 0;
  return xml;
};
Tsum.prototype.tapDialogButtonViaUi = function (box) {
  const xml = this.dumpUiXml();
  if (xml === "") {
    return false;
  }
  const nodes = xml.match(/<node[^>]*>/g);
  if (nodes === null) {
    return false;
  }
  const margin = Math.max(8, Math.round(this.originScreenHeight * 0.01));
  let labelled = null,
    positive = null,
    button = null,
    clickable = null;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const bounds = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
    if (bounds === null) {
      continue;
    }
    const l = +bounds[1],
      t = +bounds[2],
      r = +bounds[3],
      b = +bounds[4];
    if (r <= l || b <= t) {
      continue;
    }
    if (
      l < box.dx0 - margin ||
      r > box.dx1 + margin ||
      t < box.dy0 - margin ||
      b > box.dy1 + margin
    ) {
      continue;
    }
    const textMatch = /text="([^"]*)"/.exec(node);
    const text = textMatch === null ? "" : textMatch[1];
    if (DialogNegativeText.test(text)) {
      continue;
    }
    const idMatch = /resource-id="([^"]*)"/.exec(node);
    const resId = idMatch === null ? "" : idMatch[1];
    const target = {
      x: Math.floor((l + r) / 2),
      y: Math.floor((t + b) / 2),
      text,
      left: l,
    };
    if (
      labelled === null &&
      DialogPositiveText.test(text.replace(/\s+/g, ""))
    ) {
      labelled = target;
    }
    if (positive === null && resId === "android:id/button1") {
      positive = target;
    }
    if (
      node.indexOf('.Button"') !== -1 &&
      (button === null || l > button.left)
    ) {
      button = target;
    }
    if (
      text !== "" &&
      node.indexOf('clickable="true"') !== -1 &&
      (clickable === null || l > clickable.left)
    ) {
      clickable = target;
    }
  }
  const target = labelled || positive || button || clickable;
  if (target === null) {
    return false;
  }
  logInfo("dialog.tapViaUi", "Tapping a dialog button found by uiautomator", {
    label: target.text,
    x: target.x,
    y: target.y,
  });
  tap(target.x, target.y, 60);
  return true;
};
Tsum.prototype.dialogChanged = function (box) {
  this.sleep(1200);
  const now = this.findSystemDialog();
  if (now === null) {
    return true;
  }
  const tol = Math.max(8, Math.round(this.originScreenHeight * 0.02));
  return (
    Math.abs(now.dy0 - box.dy0) > tol ||
    Math.abs(now.dy1 - now.dy0 - (box.dy1 - box.dy0)) > tol
  );
};
Tsum.prototype.tryDismissDialog = function (box, hint) {
  const btn = this.findDialogButton(box);
  if (btn !== null) {
    logInfo(
      "dialog.tapRightmostLabel",
      "Tapping the rightmost label in the dialog button row",
      { x: btn.x, y: btn.y },
    );
    tap(btn.x, btn.y, 60);
    if (this.dialogChanged(box)) {
      return true;
    }
  } else {
    logWarn("dialog.noButtonRow", "No button row found in the dialog panel");
  }
  if (this.tapDialogButtonViaUi(box) && this.dialogChanged(box)) {
    return true;
  }
  if (hint !== undefined && hint !== null) {
    logInfo(
      "dialog.tapPageHint",
      "Trying the coordinates recorded for the matched page variant",
      { x: hint.x, y: hint.y },
    );
    this.tap(hint);
    if (this.dialogChanged(box)) {
      return true;
    }
  }
  if (this.autoLaunch) {
    logWarn("dialog.dpadFallback", "Falling back to dpad focus and enter");
    for (let i = 0; i < 5; i++) {
      keycode("KEYCODE_DPAD_RIGHT", 50);
      this.sleep(100);
    }
    keycode("KEYCODE_ENTER", 50);
    if (this.dialogChanged(box)) {
      return true;
    }
  }
  logError(
    "dialog.dismissFailed",
    "Could not dismiss the dialog -- send the saved screenshot if this keeps happening",
  );
  this.saveDebugScreenshot("dialog");
  return false;
};
Tsum.prototype.dismissSystemDialog = function (hint) {
  let dismissed = false;
  for (let round = 0; round < 3 && this.isRunning; round++) {
    const box = this.findSystemDialog();
    if (box === null) {
      return dismissed;
    }
    logInfo("dialog.detected", "Native dialog on screen", {
      x: box.dx0,
      y: box.dy0,
      width: box.dx1 - box.dx0,
      height: box.dy1 - box.dy0,
      units: "devicePx",
    });
    if (!this.tryDismissDialog(box, hint)) {
      return dismissed;
    }
    dismissed = true;
    this.isStartupPhase = true;
  }
  return dismissed;
};
Tsum.prototype.saveDebugScreenshot = function (tag) {
  if (Date.now() - (this._lastDebugShot || 0) < 5 * 60 * 1e3) {
    return;
  }
  this._lastDebugShot = Date.now();
  const path = this.storagePath + "/tmp/" + tag + "_" + Date.now() + ".png";
  const img = this.dialogScreenshot(
    this.originScreenWidth,
    this.originScreenHeight,
  );
  try {
    saveImage(img, path);
    logInfo("dialog.screenSaved", "Saved a debug screenshot", { path });
  } catch (e) {
    logWarn("dialog.screenSaveFailed", "Could not save the debug screenshot", {
      path,
      errorText: "" + e,
    });
  } finally {
    releaseImage(img);
  }
};
const StallDialogAfter = 12;
const StallRestartAfter = 30;
const StallMaxRestarts = 3;
Tsum.prototype.newStallGuard = function (where) {
  return {
    where,
    page: "",
    repeats: 0,
    rounds: 0,
    dialogTried: false,
    restarts: 0,
    noRoute: "",
  };
};
Tsum.prototype.checkStall = function (guard, page) {
  guard.rounds++;
  if (page !== guard.page) {
    guard.page = page;
    guard.repeats = 0;
  } else {
    guard.repeats++;
  }
  const stuck = Math.max(guard.repeats, Math.floor(guard.rounds / 2));
  if (!guard.dialogTried && stuck >= StallDialogAfter) {
    guard.dialogTried = true;
    logWarn(
      "stall.checkingDialog",
      "Stuck on a page; checking for a native dialog",
      { where: guard.where, page },
    );
    this.dismissSystemDialog();
    return;
  }
  if (stuck < StallRestartAfter) {
    return;
  }
  guard.repeats = 0;
  guard.rounds = 0;
  guard.dialogTried = false;
  if (guard.restarts >= StallMaxRestarts || !this.autoLaunch) {
    logError(
      "stall.givingUp",
      this.autoLaunch
        ? "Still stuck after restarting the game; waiting before trying again"
        : 'Still stuck -- enable "Auto launch app" to let the script restart the game',
      {
        where: guard.where,
        page,
        restarts: guard.restarts,
        maxRestarts: StallMaxRestarts,
        autoLaunch: this.autoLaunch,
        waitMs: 3e4,
      },
    );
    this.saveDebugScreenshot("stall");
    this.saveCorpusFrame("stall");
    this.sleep(3e4);
    return;
  }
  guard.restarts++;
  logWarn("stall.restartingApp", "Stuck on a page; restarting the game app", {
    where: guard.where,
    page,
    restarts: guard.restarts,
    maxRestarts: StallMaxRestarts,
  });
  this.forceRestartApp();
};
const CorpusMinIntervalMs = 20 * 1e3;
const CorpusMaxPerSession = 40;
Tsum.prototype.corpusDir = function () {
  return this.storagePath + "/" + Config.recordDir + "/corpus";
};
Tsum.prototype.saveCorpusFrame = function (tag) {
  if (!this.collectUnknownScreens) {
    return false;
  }
  if (this._corpusShots >= CorpusMaxPerSession) {
    return false;
  }
  if (Date.now() - (this._lastCorpusShot || 0) < CorpusMinIntervalMs) {
    return false;
  }
  this._lastCorpusShot = Date.now();
  this._corpusShots++;
  const dir = this.corpusDir();
  const stamp = tag + "_" + Date.now();
  const base = dir + "/" + stamp;
  execute("mkdir -p " + dir);
  const full = this.dialogScreenshot(
    this.originScreenWidth,
    this.originScreenHeight,
  );
  try {
    saveImage(full, base + ".png");
  } catch (e) {
    logWarn("corpus.saveFailed", "Could not save a corpus file", {
      file: base + ".png",
      errorText: "" + e,
    });
    return false;
  } finally {
    releaseImage(full);
  }
  const scaled = this.screenshot();
  try {
    saveImage(scaled, base + ".scaled.png");
  } catch (e) {
    logWarn("corpus.saveFailed", "Could not save a corpus file", {
      file: base + ".scaled.png",
      errorText: "" + e,
    });
  } finally {
    releaseImage(scaled);
  }
  try {
    writeFile(base + ".json", this.corpusSidecar(tag));
  } catch (e) {
    logWarn("corpus.saveFailed", "Could not save a corpus file", {
      file: base + ".json",
      errorText: "" + e,
    });
  }
  logInfo("corpus.saved", "Saved an unrecognised screen to the corpus", {
    frame: stamp,
    shots: this._corpusShots,
    maxPerSession: CorpusMaxPerSession,
  });
  return true;
};
Tsum.prototype.corpusSidecar = function (tag) {
  const quote = function (s) {
    return '"' + s + '"';
  };
  const num = function (key, value) {
    return quote(key) + ": " + value;
  };
  const bool = function (key, value) {
    return quote(key) + ": " + (value ? "true" : "false");
  };
  const special = !!(this.settings && this.settings.specialScreenRatio);
  return [
    "{",
    "  " + quote("tag") + ": " + quote(tag) + ",",
    "  " +
      quote("screen") +
      ": {" +
      num("width", this.originScreenWidth) +
      ", " +
      num("height", this.originScreenHeight) +
      "},",
    "  " + quote("geometry") + ": {",
    "    " +
      num("gameOffsetX", this.gameOffsetX) +
      ", " +
      num("gameOffsetY", this.gameOffsetY) +
      ",",
    "    " +
      num("gameWidth", this.gameWidth) +
      ", " +
      num("gameHeight", this.gameHeight) +
      ",",
    "    " +
      num("captureGameRatio", this.captureGameRatio) +
      ", " +
      num("resizeRatio", this.resizeRatio) +
      ",",
    "    " +
      num("playOffsetX", this.playOffsetX) +
      ", " +
      num("playOffsetY", this.playOffsetY) +
      ",",
    "    " +
      num("playWidth", this.playWidth) +
      ", " +
      num("playHeight", this.playHeight),
    "  },",
    "  " + quote("build") + ": " + quote(this.gameBuild()) + ",",
    "  " + bool("specialScreenRatio", special) + ",",
    "  " + bool("startupPhase", this.isStartupPhase) + ",",
    "  " + quote("candidates") + ": [" + this.corpusCandidates() + "],",
    "  " + quote("notes") + ": " + quote(""),
    "}",
  ].join("\n");
};
Tsum.prototype.corpusCandidates = function () {
  const img = this.screenshot();
  const parts = [];
  try {
    let nearestKey = "";
    let nearestFailed = -1;
    for (const key in Page) {
      const match = gPages.score(this, img, key, Page[key]);
      if (match.pass) {
        parts.push(
          '{"key": "' +
            key +
            '", "name": "' +
            match.page.name +
            '", "score": ' +
            match.score.toFixed(3) +
            ', "probes": ' +
            match.probes +
            "}",
        );
      } else if (
        match.probes > 0 &&
        (nearestFailed < 0 || match.failed.length < nearestFailed)
      ) {
        nearestFailed = match.failed.length;
        nearestKey = key;
      }
    }
    if (parts.length === 0 && nearestKey !== "") {
      parts.push(
        '{"key": "' +
          nearestKey +
          '", "matched": false, "probesFailed": ' +
          nearestFailed +
          "}",
      );
    }
  } finally {
    releaseImage(img);
  }
  return parts.join(", ");
};
const StatsGlyphW = 10;
const StatsGlyphH = 14;
const StatsGlyphPoints = (function () {
  const pts = [];
  for (let y = 0; y < StatsGlyphH; y++) {
    for (let x = 0; x < StatsGlyphW; x++) {
      pts.push({ x, y });
    }
  }
  return pts;
})();
const StatsDigits = {
  0: [
    "...####...",
    "..##..##..",
    ".##....##.",
    ".##....##.",
    "###....###",
    "###....###",
    "###....###",
    "###....###",
    "###....###",
    "###....###",
    ".##....##.",
    ".##....##.",
    "..##..##..",
    "...####...",
  ],
  1: [
    ".....#####",
    "..########",
    "##########",
    ".....#####",
    ".....#####",
    ".....#####",
    ".....#####",
    ".....#####",
    ".....#####",
    ".....#####",
    ".....#####",
    ".....#####",
    ".....#####",
    "......###.",
  ],
  2: [
    "...#####..",
    ".###..###.",
    ".##....###",
    ".##....###",
    ".#.....###",
    ".......###",
    "......###.",
    ".....####.",
    "...####...",
    "..####....",
    ".###......",
    ".##.......",
    "####......",
    "##########",
  ],
  3: [
    "..######..",
    ".###..###.",
    ".##....##.",
    ".#.....##.",
    ".......##.",
    "......##..",
    "...####...",
    "......###.",
    ".......##.",
    ".......###",
    "##.....###",
    "##.....##.",
    ".###..###.",
    "..#####...",
  ],
  4: [
    "......#...",
    ".....###..",
    "....####..",
    "....####..",
    "...##.##..",
    "...#..##..",
    "..##..##..",
    ".##...##..",
    ".#....##..",
    "##....##..",
    "##########",
    ".#########",
    "......##..",
    "......##..",
  ],
  5: [
    ".########.",
    ".########.",
    ".##.......",
    ".##.......",
    "###..##...",
    "#########.",
    "###...###.",
    ".#.....###",
    ".......###",
    ".......###",
    "##.....###",
    "##.....##.",
    ".###..###.",
    "..#####...",
  ],
  6: [
    "...#####..",
    ".###...##.",
    ".##.....#.",
    ".##.......",
    "###.......",
    "########..",
    "###....##.",
    "###....###",
    "###....###",
    "###....###",
    ".##....###",
    ".##....##.",
    ".###...##.",
    "...####...",
  ],
  7: [
    "##########",
    "##########",
    ".......###",
    ".......##.",
    "......###.",
    "......##..",
    ".....###..",
    ".....##...",
    "....###...",
    "...###....",
    "...###....",
    "...##.....",
    "..###.....",
    "..##......",
  ],
  8: [
    "...####...",
    ".###..###.",
    ".##...###.",
    ".##....##.",
    ".##....##.",
    ".###..###.",
    "..######..",
    ".###..###.",
    "###....###",
    "###....###",
    "###....###",
    "###....###",
    ".###..###.",
    "...#####..",
  ],
  9: [
    "..######..",
    ".###..###.",
    ".##....##.",
    "###....###",
    "###....###",
    "###....###",
    "###....###",
    ".##....###",
    "..########",
    ".......###",
    ".......##.",
    ".#.....##.",
    ".##...###.",
    "..#####...",
  ],
};
const StatsDigitAspect = {
  0: 0.79,
  1: 0.5,
  2: 0.73,
  3: 0.77,
  4: 0.8,
  5: 0.74,
  6: 0.77,
  7: 0.75,
  8: 0.76,
  9: 0.75,
  "/": 0.36,
};
const StatsSlash = [
  ".......###",
  "......####",
  "......###.",
  ".....####.",
  ".....###..",
  "....####..",
  "....###...",
  "...###....",
  "...###....",
  "..###.....",
  ".###......",
  ".###......",
  "###.......",
  "##........",
];
const StatsSlashDigits = Object.assign({ "/": StatsSlash }, StatsDigits);
const StatsRegions = {
  score: {
    name: "score",
    x: 60,
    y: 604,
    w: 960,
    h: 162,
    lo: [200, 140, 0],
    hi: [255, 255, 150],
  },
  finalCoins: {
    name: "final coins",
    x: 400,
    y: 1046,
    w: 376,
    h: 80,
    lo: [220, 220, 220],
    hi: [255, 255, 255],
  },
  finalMedals: {
    name: "final medals",
    x: 400,
    y: 980,
    w: 376,
    h: 90,
    lo: [220, 220, 220],
    hi: [255, 255, 255],
  },
  finalCoinsMedals: {
    name: "final coins (medals)",
    x: 400,
    y: 1072,
    w: 376,
    h: 88,
    lo: [220, 220, 220],
    hi: [255, 255, 255],
  },
  baseCounters: {
    name: "base counters",
    x: 368,
    y: 286,
    w: 432,
    h: 78,
    lo: [40, 40, 40],
    hi: [255, 255, 255],
  },
};
const StatsSeparatorHeight = 0.62;
const StatsFieldGapHeights = 1.2;
const StatsDigitMinWidth = 0.33;
const StatsDigitMaxWidth = 0.9;
const StatsMinGlyphScore = 0.72;
const StatsMinGlyphMargin = 0.03;
const StatsMaxDigits = 12;
const StatsScorePageWaitMs = 15 * 1e3;
const StatsSettleMs = 8 * 1e3;
const StatsSettleMissLimit = 6;
const StatsScorePageMaxWaitMs = 60 * 1e3;
const StatsBlindTapSpot = { x: 540, y: 1e3 };
const StatsSkipTapMs = 400;
const StatsUnknownTapMs = 1500;
const StatsBaseCoinShotAfter = 4;
const StatsMaxDebugShots = 30;
const StatsIdColumn = "id";
const StatsBaseColumns = [
  StatsIdColumn,
  "datetime",
  "script_version",
  "skill_type",
  "tsum",
  "build",
  "duration_seconds",
  "score",
  "base_coins",
  "final_coins",
  "medals",
];
function statsFileName(date) {
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  return (
    "stats_" +
    date.getUTCFullYear() +
    (month < 10 ? "0" : "") +
    month +
    (day < 10 ? "0" : "") +
    day +
    ".csv"
  );
}
const StatsSettingColumns = [
  "bubbleStrategy",
  "useFan",
  "maxChainsPerScan",
  "maxChain",
  "linkReachPercent",
  "prioritizeMyTsum",
  "bonusScore",
  "bonusCoin",
  "bonusExp",
  "bonusTime",
  "bonusBubble",
  "bonus5to4",
  "bonusCombo",
  "skillLevel",
  "skillWaitingTime",
  "skillAutoTap",
  "lorcanaCard",
  "noSkillLastFeverSec",
  "holdBubblesLastFeverSec",
  "skillSettleMs",
  "skillReactivationTenths",
];
function statsSettingsPayload(settings) {
  if (!settings) {
    return undefined;
  }
  const from = settings;
  const out = {};
  for (let i = 0; i < StatsSettingColumns.length; i++) {
    out[StatsSettingColumns[i]] = from[StatsSettingColumns[i]];
  }
  return out;
}
function statsImageOk(img) {
  return !!img;
}
function statsGlyphBitmap(mask, box) {
  let cur = cropImage(mask, box.x, box.y, box.width, box.height);
  if (!statsImageOk(cur)) {
    return null;
  }
  try {
    while (true) {
      const size = getImageSize(cur);
      if (size.width <= StatsGlyphW * 2 && size.height <= StatsGlyphH * 2) {
        break;
      }
      const nw = Math.max(StatsGlyphW, Math.ceil(size.width / 2));
      const nh = Math.max(StatsGlyphH, Math.ceil(size.height / 2));
      if (nw === size.width && nh === size.height) {
        break;
      }
      const half = resizeImage(cur, nw, nh);
      if (!statsImageOk(half)) {
        return null;
      }
      releaseImage(cur);
      cur = half;
    }
    const small = resizeImage(cur, StatsGlyphW, StatsGlyphH);
    if (!statsImageOk(small)) {
      return null;
    }
    releaseImage(cur);
    cur = small;
    const samples = getImageColors(cur, StatsGlyphPoints);
    const rows = [];
    for (let y = 0; y < StatsGlyphH; y++) {
      let row = "";
      for (let x = 0; x < StatsGlyphW; x++) {
        row += samples[y * StatsGlyphW + x].r >= 110 ? "#" : ".";
      }
      rows.push(row);
    }
    return rows;
  } finally {
    releaseImage(cur);
  }
}
function statsSplitJoined(img, region, box, tallest) {
  if (box.width <= tallest) {
    return [box];
  }
  const minW = Math.ceil(tallest * StatsDigitMinWidth);
  const first = minW;
  const last = Math.min(
    Math.floor(tallest * StatsDigitMaxWidth),
    box.width - 1 - minW,
  );
  if (first > last) {
    return [box];
  }
  const points = [];
  for (let y = 0; y < box.height; y++) {
    for (let x = 0; x < box.width; x++) {
      points.push({ x: box.x + x, y: box.y + y });
    }
  }
  const pixels = getImageColors(img, points);
  const light = [];
  const inked = [];
  for (let x = 0; x < box.width; x++) {
    light.push(0);
  }
  for (let y = 0; y < box.height; y++) {
    const row = [];
    for (let x = 0; x < box.width; x++) {
      const p = pixels[y * box.width + x];
      const above = Math.min(
        p.r - region.lo[0],
        p.g - region.lo[1],
        p.b - region.lo[2],
      );
      const on =
        above >= 0 &&
        p.r <= region.hi[0] &&
        p.g <= region.hi[1] &&
        p.b <= region.hi[2];
      row.push(on);
      if (on) {
        light[x] += above;
      }
    }
    inked.push(row);
  }
  let cut = first;
  for (let x = first + 1; x <= last; x++) {
    if (light[x] < light[cut]) {
      cut = x;
    }
  }
  let cutEnd = cut;
  while (cutEnd < last && light[cutEnd + 1] === light[cut]) {
    cutEnd++;
  }
  const bound = function (x0, x1) {
    let minX = box.width,
      maxX = -1,
      minY = box.height,
      maxY = -1,
      area = 0;
    for (let y = 0; y < box.height; y++) {
      for (let x = x0; x < x1; x++) {
        if (!inked[y][x]) {
          continue;
        }
        area++;
        if (x < minX) {
          minX = x;
        }
        if (x > maxX) {
          maxX = x;
        }
        if (y < minY) {
          minY = y;
        }
        if (y > maxY) {
          maxY = y;
        }
      }
    }
    return maxX < 0
      ? null
      : {
          x: box.x + minX,
          y: box.y + minY,
          width: maxX - minX + 1,
          height: maxY - minY + 1,
          area,
        };
  };
  const left = bound(0, cut);
  const right = bound(cutEnd + 1, box.width);
  logDebug("stats.joinedGlyphsCut", {
    region: region.name,
    x: box.x,
    width: box.width,
    tallest,
    cutAt: cut,
    cutWidth: cutEnd - cut + 1,
    light: light[cut],
  });
  const parts = [];
  if (left !== null) {
    parts.push(left);
  }
  if (right !== null) {
    const rest = statsSplitJoined(img, region, right, tallest);
    for (let i = 0; i < rest.length; i++) {
      parts.push(rest[i]);
    }
  }
  return parts;
}
function statsMatchGlyph(rows, aspect, slash) {
  const templates = slash === true ? StatsSlashDigits : StatsDigits;
  let best = -1;
  let second = -1;
  let digit = "";
  for (const d in templates) {
    const template = templates[d];
    let same = 0;
    for (let y = 0; y < StatsGlyphH; y++) {
      const got = rows[y];
      const want = template[y];
      for (let x = 0; x < StatsGlyphW; x++) {
        if (got.charAt(x) === want.charAt(x)) {
          same++;
        }
      }
    }
    let score = same / (StatsGlyphW * StatsGlyphH);
    const off = Math.abs(aspect - StatsDigitAspect[d]);
    if (off > 0.12) {
      score -= 0.35 * off;
    }
    if (score > best) {
      second = best;
      best = score;
      digit = d;
    } else if (score > second) {
      second = score;
    }
  }
  return { digit, score: best, margin: best - second };
}
Tsum.prototype.readStatsNumber = function (region) {
  const fields = this.readStatsNumbers(region);
  return fields !== null && fields.length === 1 ? fields[0] : null;
};
Tsum.prototype.readStatsNumbers = function (region) {
  const origin = this.toRealXY(region.x, region.y);
  const w = Math.floor(region.w * this.captureGameRatio);
  const h = Math.floor(region.h * this.captureGameRatio);
  if (w < 16 || h < 8) {
    return null;
  }
  const scale = region.scale !== undefined ? region.scale : 1;
  let outW = Math.floor((region.w / 2) * scale);
  let outH = Math.floor((region.h / 2) * scale);
  if (outW === w || (outW > w && scale <= 1)) {
    outW = 0;
    outH = 0;
  }
  const img = getScreenshotModify(origin.x, origin.y, w, h, outW, outH, 100);
  if (!statsImageOk(img)) {
    return null;
  }
  let mask = null;
  try {
    const masked = inRange(
      img,
      region.lo[2],
      region.lo[1],
      region.lo[0],
      0,
      region.hi[2],
      region.hi[1],
      region.hi[0],
      255,
    );
    if (!statsImageOk(masked)) {
      return null;
    }
    mask = masked;
    const boxes = findContours(mask, 2, 0);
    if (boxes.length === 0) {
      return null;
    }
    boxes.sort(function (a, b) {
      return a.x - b.x;
    });
    let tallest = 0;
    for (let i = 0; i < boxes.length; i++) {
      if (boxes[i].height > tallest) {
        tallest = boxes[i].height;
      }
    }
    const cropH = getImageSize(mask).height;
    const glyphs = [];
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.height < tallest * StatsSeparatorHeight || box.width < 2) {
        continue;
      }
      if (box.y === 0 || box.y + box.height >= cropH) {
        logDebug("stats.clippedGlyph", {
          region: region.name,
          x: box.x,
          y: box.y,
          height: box.height,
          cropHeight: cropH,
        });
        return null;
      }
      const parts = statsSplitJoined(img, region, box, tallest);
      for (let j = 0; j < parts.length; j++) {
        glyphs.push(parts[j]);
      }
    }
    const fields = [];
    const gap = tallest * StatsFieldGapHeights;
    let digits = "";
    let read = 0;
    let prevRight = -1;
    for (let i = 0; i < glyphs.length; i++) {
      const box = glyphs[i];
      if (read >= StatsMaxDigits) {
        logDebug("stats.tooManyGlyphs", {
          region: region.name,
          digits: read,
          maxDigits: StatsMaxDigits,
        });
        return null;
      }
      const rows = statsGlyphBitmap(mask, box);
      if (rows === null) {
        return null;
      }
      const match = statsMatchGlyph(rows, box.width / box.height, region.slash);
      if (
        match.score < StatsMinGlyphScore ||
        match.margin < StatsMinGlyphMargin
      ) {
        logDebug("stats.unreadableGlyph", {
          region: region.name,
          x: box.x,
          bestDigit: match.digit,
          score: +match.score.toFixed(2),
          margin: +match.margin.toFixed(2),
          minScore: StatsMinGlyphScore,
          minMargin: StatsMinGlyphMargin,
        });
        return null;
      }
      if (match.digit === "/") {
        if (digits === "") {
          return null;
        }
        fields.push(parseInt(digits, 10));
        digits = "";
        prevRight = box.x + box.width;
        continue;
      }
      if (digits !== "" && box.x - prevRight > gap) {
        fields.push(parseInt(digits, 10));
        digits = "";
      }
      digits += match.digit;
      read++;
      prevRight = box.x + box.width;
    }
    if (digits !== "") {
      fields.push(parseInt(digits, 10));
    }
    for (let i = 0; i < fields.length; i++) {
      if (isNaN(fields[i])) {
        return null;
      }
    }
    return fields.length > 0 ? fields : null;
  } catch (e) {
    logDebug("stats.readFailed", { region: region.name, errorText: String(e) });
    return null;
  } finally {
    if (mask != null) {
      releaseImage(mask);
    }
    releaseImage(img);
  }
};
function statsScoreButtonsReady(ts, img) {
  return gPages.score(ts, img, "ScorePage.buttons", StatsScoreButtons).pass;
}
function statsScoreMedalsShown(ts, img) {
  return gPages.score(ts, img, "ScorePage.medals", StatsScoreMedalRow).pass;
}
function statsScorePlayShown(ts, img) {
  return gPages.score(ts, img, "ScorePage.play", StatsScorePlay).pass;
}
Tsum.prototype.readTallyRow = function () {
  const img = this.screenshot();
  try {
    const buttons = statsScoreButtonsReady(this, img);
    this.tallyRow = {
      buttons,
      medals: buttons && statsScoreMedalsShown(this, img),
      play: buttons && statsScorePlayShown(this, img),
    };
  } finally {
    releaseImage(img);
  }
};
const StatsScoreButtons = {
  name: "ScorePage",
  colors: ScorePageButtons,
  back: Page.ScorePage.back,
  next: Page.ScorePage.next,
};
const StatsScoreMedalRow = {
  name: "ScorePage",
  colors: ScorePageMedalRow,
  back: Page.ScorePage.back,
  next: Page.ScorePage.next,
};
const StatsScorePlay = {
  name: "ScorePage",
  colors: ScorePagePlay,
  back: Page.ScorePage.back,
  next: Page.ScorePage.next,
};
Tsum.prototype.readSettledStatsNumber = function (region) {
  const deadline = Date.now() + StatsSettleMs;
  const seen = {};
  let reads = 0;
  let misses = 0;
  while (this.isRunning) {
    const value = this.readStatsNumber(region);
    if (value !== null) {
      reads++;
      seen[value] = (seen[value] || 0) + 1;
      if (seen[value] >= 2) {
        return value;
      }
    } else {
      misses++;
      if (reads === 0 && misses >= StatsSettleMissLimit) {
        logWarn(
          "stats.neverRead",
          "A stats number would not read at all; leaving it blank",
          { region: region.name, looks: misses },
        );
        return null;
      }
    }
    if (Date.now() > deadline) {
      logWarn(
        "stats.neverSettled",
        "A stats number never settled; leaving it blank",
        { region: region.name, reads, misses, values: seen },
      );
      return null;
    }
    this.sleep(350);
  }
  return null;
};
const MyTsumPoints = (function () {
  const n = MyTsumPortrait.grid;
  const bottom = Math.round(n * MyTsumPortrait.maskBottom);
  const pts = [];
  for (let y = 0; y < n - bottom; y++) {
    for (let x = 0; x < n; x++) {
      const dx = (x + 0.5) / n - 0.5;
      const dy = (y + 0.5) / n - 0.5;
      if (Math.sqrt(dx * dx + dy * dy) > MyTsumPortrait.maskRadius) {
        continue;
      }
      pts.push({ x, y });
    }
  }
  return pts;
})();
const MyTsumChannels = MyTsumPoints.length * 3;
const MyTsumBase64 = (function () {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const table = [];
  for (let i = 0; i < 128; i++) {
    table.push(-1);
  }
  for (let i = 0; i < alphabet.length; i++) {
    table[alphabet.charCodeAt(i)] = i;
  }
  return table;
})();
function myTsumDecode(packed) {
  return myTsumUnpack(packed, MyTsumChannels);
}
function myTsumUnpack(packed, count) {
  const out = [];
  let bits = 0;
  let held = 0;
  for (let i = 0; i < packed.length; i++) {
    const code = packed.charCodeAt(i);
    const value = code < 128 ? MyTsumBase64[code] : -1;
    if (value < 0) {
      return null;
    }
    bits = ((bits << 6) | value) & 255;
    held += 6;
    while (held >= 4) {
      held -= 4;
      out.push(((bits >> held) & 15) * 17);
    }
  }
  if (out.length < count) {
    return null;
  }
  out.length = count;
  return out;
}
function myTsumDecodeColor(hex) {
  if (hex.length !== 6) {
    return null;
  }
  const v = [];
  for (let i = 0; i < 6; i += 2) {
    const byte = parseInt(hex.substring(i, i + 2), 16);
    if (!(byte >= 0 && byte <= 255)) {
      return null;
    }
    v.push(byte);
  }
  return { b: v[0], g: v[1], r: v[2] };
}
function myTsumBoardColor(short) {
  if (short === "") {
    return null;
  }
  const lib = myTsumLibrary();
  for (let i = 0; i < lib.length; i++) {
    if (lib[i].short === short) {
      return lib[i].board;
    }
  }
  return null;
}
var myTsumLibraryCache = null;
var myTsumLibraryTsums = 0;
function myTsumLoadLibrary(file, withBoard) {
  const empty = [];
  if (typeof getScriptPath !== "function") {
    logWarn("tsums.noLibrary", { reason: "no script path" });
    return empty;
  }
  const path = getScriptPath() + "/" + file;
  const text = readFile(path);
  if (text === "") {
    logWarn("tsums.noLibrary", { reason: "unreadable", file: path });
    return empty;
  }
  const lines = text.split("\n");
  const lib = [];
  let header = false;
  let stale = 0;
  let boardOk = false;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (line.charAt(line.length - 1) === "\r") {
      line = line.substring(0, line.length - 1);
    }
    if (line === "" || line.charAt(0) === "#") {
      continue;
    }
    if (!header) {
      header = true;
      const fields = line.split(" ");
      if (
        fields[0] !== MyTsumPortrait.magic ||
        fields[1] !== MyTsumPortrait.format
      ) {
        logWarn("tsums.staleTemplate", { file: path, header: line });
        return empty;
      }
      let cells = -1;
      for (let f = 2; f < fields.length; f++) {
        if (fields[f].substring(0, 6) === "cells=") {
          cells = parseInt(fields[f].substring(6), 10);
        }
        if (fields[f].substring(0, 6) === "board=") {
          boardOk = fields[f].substring(6) === MyTsumBoard.tag;
        }
      }
      if (cells !== MyTsumPoints.length) {
        logWarn("tsums.staleTemplate", {
          file: path,
          cells,
          expected: MyTsumPoints.length,
        });
        return empty;
      }
      if (withBoard && !boardOk) {
        logWarn("tsums.noBoardColors", {
          file: path,
          expected: MyTsumBoard.tag,
        });
      }
      continue;
    }
    const parts = line.split("\t");
    const sig = parts.length >= 4 ? myTsumDecode(parts[3]) : null;
    if (sig === null) {
      stale++;
      continue;
    }
    const en =
      parts[1] !== "" ? parts[1] : parts[2] !== "" ? parts[2] : parts[0];
    const jp = parts[2] !== "" ? parts[2] : en;
    lib.push({
      short: parts[0],
      names: { ["global"]: en, ["jp"]: jp },
      vec: myTsumPrepare(sig),
      board: boardOk && parts.length >= 5 ? myTsumDecodeColor(parts[4]) : null,
    });
  }
  if (stale > 0) {
    logWarn("tsums.staleTemplate", {
      file: path,
      ignored: stale,
      kept: lib.length,
    });
  }
  if (lib.length === 0) {
    logWarn("tsums.noLibrary", { reason: "no usable rows", file: path });
  } else {
    logDebug("tsums.libraryLoaded", { file: path, tsums: lib.length });
  }
  return lib;
}
function myTsumLibrary() {
  if (myTsumLibraryCache !== null) {
    return myTsumLibraryCache;
  }
  const lib = myTsumLoadLibrary(MyTsumPortrait.library, true);
  myTsumLibraryCache = lib;
  myTsumLibraryTsums = lib.length;
  return lib;
}
function myTsumPrepare(sig) {
  const v = [];
  for (let i = 0; i + 2 < sig.length; i += 3) {
    const r = sig[i];
    const g = sig[i + 1];
    const b = sig[i + 2];
    v.push((r + g + b) / 3, r - g, (r + g) / 2 - b);
  }
  for (let axis = 0; axis < 3; axis++) {
    let mean = 0;
    let n = 0;
    for (let i = axis; i < v.length; i += 3) {
      mean += v[i];
      n++;
    }
    mean /= n;
    for (let i = axis; i < v.length; i += 3) {
      v[i] -= mean;
    }
  }
  let sum = 0;
  for (let i = 0; i < v.length; i++) {
    sum += v[i] * v[i];
  }
  const norm = Math.sqrt(sum);
  if (norm > 0) {
    for (let i = 0; i < v.length; i++) {
      v[i] /= norm;
    }
  }
  return v;
}
function myTsumSimilarity(a, b) {
  let dot = 0;
  for (let i = 0; i < a.length && i < b.length; i++) {
    dot += a[i] * b[i];
  }
  return dot;
}
function myTsumMatch(sig, build, library) {
  const lib = library !== undefined ? library : myTsumLibrary();
  const vec = myTsumPrepare(sig);
  let best = -2;
  let second = -2;
  let winner = -1;
  for (let i = 0; i < lib.length; i++) {
    const score = myTsumSimilarity(vec, lib[i].vec);
    if (score > best) {
      second = best;
      best = score;
      winner = i;
    } else if (score > second) {
      second = score;
    }
  }
  if (winner < 0) {
    return null;
  }
  return {
    short: lib[winner].short,
    full: lib[winner].names[build],
    build,
    score: best,
    margin: second < -1 ? best : best - second,
  };
}
Tsum.prototype.myTsumSignature = function (rect) {
  const from = this.toRealXY(rect.from.x, rect.from.y);
  const to = this.toRealXY(rect.to.x, rect.to.y);
  const w = to.x - from.x;
  const h = to.y - from.y;
  const n = MyTsumPortrait.grid;
  if (w < n || h < n) {
    return null;
  }
  let cur = getScreenshotModify(from.x, from.y, w, h, 0, 0, 100);
  if (!statsImageOk(cur)) {
    return null;
  }
  try {
    while (true) {
      const size = getImageSize(cur);
      if (size.width <= n * 2 && size.height <= n * 2) {
        break;
      }
      const nw = Math.max(n, Math.ceil(size.width / 2));
      const nh = Math.max(n, Math.ceil(size.height / 2));
      if (nw === size.width && nh === size.height) {
        break;
      }
      const half = resizeImage(cur, nw, nh);
      if (!statsImageOk(half)) {
        return null;
      }
      releaseImage(cur);
      cur = half;
    }
    const small = resizeImage(cur, n, n);
    if (!statsImageOk(small)) {
      return null;
    }
    releaseImage(cur);
    cur = small;
    const samples = getImageColors(cur, MyTsumPoints);
    const sig = [];
    for (let i = 0; i < samples.length; i++) {
      sig.push(samples[i].r, samples[i].g, samples[i].b);
    }
    return sig;
  } catch (e) {
    logDebug("tsums.readFailed", { errorText: String(e) });
    return null;
  } finally {
    releaseImage(cur);
  }
};
Tsum.prototype.selectedTsum = function () {
  if (myTsumLibrary().length === 0) {
    return null;
  }
  const sig = this.myTsumSignature(MyTsumPortrait.icon);
  if (sig === null) {
    logWarn("tsums.unreadable", "Could not read the pre-round tsum icon");
    return null;
  }
  const match = myTsumMatch(sig, this.gameBuild());
  if (match === null) {
    return null;
  }
  return {
    short: match.short,
    full: match.full,
    build: match.build,
    score: match.score,
    margin: match.margin,
    confident:
      match.score >= MyTsumPortrait.minScore &&
      match.margin >= MyTsumPortrait.minMargin,
  };
};
Tsum.prototype.identifyMyTsum = function () {
  const selected = this.selectedTsum();
  this.myTsum = selected !== null && selected.confident ? selected.short : "";
  if (selected === null) {
    return;
  }
  if (selected.confident) {
    logInfo("tsums.identified", {
      tsum: selected.short,
      name: selected.full,
      build: selected.build,
      score: +selected.score.toFixed(3),
      margin: +selected.margin.toFixed(3),
    });
    this.banner("Tsum: " + selected.full);
  } else {
    logWarn(
      "tsums.unidentified",
      "No tsum in the library matched the pre-round icon well enough; leaving the column empty",
      {
        best: selected.short,
        score: +selected.score.toFixed(3),
        margin: +selected.margin.toFixed(3),
        minScore: MyTsumPortrait.minScore,
        minMargin: MyTsumPortrait.minMargin,
        signatures: myTsumLibrary().length,
        library: myTsumLibraryTsums,
      },
    );
  }
};
const DetectMyTsumSettleMs = 500;
function detectMyTsum(settings) {
  if (gRunActive || ts !== undefined) {
    if (ts !== undefined) {
      ts.banner("Stop the run to test MyTsum detection here", 4e3);
    }
    return JSON.stringify({ reason: "run" });
  }
  const probe = new Tsum(
    settings !== undefined && settings.specialScreenRatio === true,
    logStringsFor(settings !== undefined ? settings.locale : undefined),
  );
  sleep(DetectMyTsumSettleMs);
  const selected = probe.selectedTsum();
  if (selected === null) {
    const noLibrary = myTsumLibrary().length === 0;
    probe.banner(
      noLibrary
        ? "MyTsum not read: no tsum library"
        : "MyTsum icon unreadable: is the game on the pre-round screen?",
      4e3,
    );
    return JSON.stringify({ reason: noLibrary ? "library" : "unreadable" });
  }
  logInfo("tsums.detected", {
    tsum: selected.short,
    name: selected.full,
    build: selected.build,
    score: +selected.score.toFixed(3),
    margin: +selected.margin.toFixed(3),
    confident: selected.confident,
  });
  probe.banner(
    (selected.confident ? "Tsum: " : "Tsum? ") +
      selected.full +
      " (" +
      selected.score.toFixed(2) +
      " / +" +
      selected.margin.toFixed(2) +
      ")",
    6e3,
  );
  return JSON.stringify(selected);
}
function statsSettingsSnapshot(settings) {
  if (!settings) {
    return undefined;
  }
  const from = settings;
  const copy = {};
  const keys = Object.keys(from);
  for (let i = 0; i < keys.length; i++) {
    copy[keys[i]] = from[keys[i]];
  }
  return copy;
}
Tsum.prototype.beginRoundStats = function () {
  this.roundStartedAt = Date.now();
  this.roundEndedAt = 0;
  this.roundUid = statsRowId(
    new Date(this.roundStartedAt),
    statsDeviceTag(this.storagePath),
  );
  this.roundSettings = statsSettingsSnapshot(this.settings);
  this.roundBaseCoins = -1;
  this.tallySkipTaps = 0;
  this.baseCoinReads = 0;
  this.baseCoinHits = 0;
};
Tsum.prototype.sampleBaseCoins = function () {
  if (!this.trackRoundStats || !this.roundStartedAt) {
    return;
  }
  this.baseCoinReads++;
  const fields = this.readStatsNumbers(StatsRegions.baseCounters);
  const value = fields === null ? null : fields[fields.length - 1];
  if (value === null || value < 0) {
    if (
      this.baseCoinHits === 0 &&
      this.baseCoinReads === StatsBaseCoinShotAfter
    ) {
      this.saveStatsDebugShot("base");
    }
    return;
  }
  this.baseCoinHits++;
  if (value > this.roundBaseCoins) {
    this.roundBaseCoins = value;
  }
};
function statsPageTally(seen) {
  const names = [];
  for (const page in seen) {
    names.push(page);
  }
  names.sort(function (a, b) {
    return seen[b] - seen[a];
  });
  const parts = [];
  for (let i = 0; i < names.length; i++) {
    parts.push(names[i] + " x" + seen[names[i]]);
  }
  return parts.length === 0 ? "nothing" : parts.join(", ");
}
Tsum.prototype.waitForScorePage = function () {
  const startedAt = Date.now();
  const hardDeadline = startedAt + StatsScorePageMaxWaitMs;
  let deadline = startedAt + StatsScorePageWaitMs;
  let sawTally = false;
  let tallyAt = 0;
  let lastTapAt = 0;
  let taps = 0;
  const seen = {};
  while (this.isRunning && Date.now() < deadline && Date.now() < hardDeadline) {
    const page = gPages.detect(1, 600);
    seen[page] = (seen[page] || 0) + 1;
    if (page === "ScorePage") {
      if (!sawTally) {
        sawTally = true;
        tallyAt = Date.now();
        deadline = Date.now() + StatsScorePageWaitMs;
      }
      if (this.tallyRow.buttons) {
        if (this.tallySkipTaps > 0) {
          logInfo(
            "stats.tallySkipped",
            "Tapped the tally through its count-up",
            { taps: this.tallySkipTaps, sinceTallyMs: Date.now() - tallyAt },
          );
        }
        return true;
      }
    } else if (preTallyPages().indexOf(page) !== -1) {
      deadline = Date.now() + StatsScorePageWaitMs;
    } else if (page === "unknown" && sawTally) {
      if (Date.now() - lastTapAt >= StatsUnknownTapMs) {
        if (taps === 0) {
          logInfo(
            "stats.tallyCovered",
            "A screen the table does not know is over the tally; tapping it away",
          );
        }
        this.tap(StatsBlindTapSpot);
        lastTapAt = Date.now();
        taps++;
      }
      deadline = Date.now() + StatsScorePageWaitMs;
    }
    this.sleep(250);
  }
  if (this.isRunning) {
    logWarn(
      "stats.scorePageGaveUp",
      sawTally
        ? "Gave up on the score page: the tally showed but never put its buttons out"
        : "Gave up on the score page: the tally never showed -- a screen above with no " +
            "dismiss handler will sit there for the whole budget",
      {
        waitedSec: +((Date.now() - startedAt) / 1e3).toFixed(1),
        sawTally,
        cappedOut: Date.now() >= hardDeadline,
        skipTaps: this.tallySkipTaps,
        blindTaps: taps,
        pagesSeen: statsPageTally(seen),
        trail: gPages.trail(8),
      },
    );
  }
  return false;
};
Tsum.prototype.finishRoundStats = function () {
  const startedAt = this.roundStartedAt;
  const endedAt = this.roundEndedAt;
  this.lastRound = null;
  if (!this.trackRoundStats || !startedAt || !endedAt) {
    this.roundStartedAt = 0;
    this.roundEndedAt = 0;
    return;
  }
  try {
    let score = null;
    let finalCoins = null;
    let medals = null;
    const sawScorePage = this.waitForScorePage();
    const windowMs = Date.now() - endedAt;
    if (sawScorePage) {
      score = this.readSettledStatsNumber(StatsRegions.score);
      if (this.tallyRow.medals) {
        medals = this.readSettledStatsNumber(StatsRegions.finalMedals);
        finalCoins = this.readSettledStatsNumber(StatsRegions.finalCoinsMedals);
      } else {
        medals = 0;
        finalCoins = this.readSettledStatsNumber(StatsRegions.finalCoins);
      }
    }
    const baseCoins = this.roundBaseCoins >= 0 ? this.roundBaseCoins : null;
    logInfo("stats.coinCounter", "Coin counter reads off the level-up screen", {
      hits: this.baseCoinHits,
      reads: this.baseCoinReads,
      windowSec: +(windowMs / 1e3).toFixed(1),
    });
    const missing = [];
    if (score === null) {
      missing.push("score");
    }
    if (finalCoins === null) {
      missing.push("coins");
    }
    if (medals === null) {
      missing.push("medals");
    }
    if (missing.length > 0) {
      this.saveStatsDebugShot(missing.join("+"));
    }
    const seconds = Math.round((endedAt - startedAt) / 1e3);
    this.lastRound = { seconds, score, baseCoins, finalCoins, medals };
    this.writeRoundStats(
      new Date(),
      seconds,
      score,
      baseCoins,
      finalCoins,
      medals,
    );
    this.runCoins.rounds++;
    if (baseCoins !== null) {
      this.runCoins.baseRounds++;
      this.runCoins.baseTotal += baseCoins;
    }
    if (finalCoins !== null) {
      this.runCoins.finalRounds++;
      this.runCoins.finalTotal += finalCoins;
    }
  } finally {
    this.roundStartedAt = 0;
    this.roundEndedAt = 0;
  }
};
function statsFileStamp(date) {
  function pad(n) {
    return (n < 10 ? "0" : "") + n;
  }
  return (
    date.getUTCFullYear() +
    pad(date.getUTCMonth() + 1) +
    pad(date.getUTCDate()) +
    "-" +
    pad(date.getUTCHours()) +
    pad(date.getUTCMinutes()) +
    pad(date.getUTCSeconds())
  );
}
Tsum.prototype.saveStatsDebugShot = function (tag) {
  if (this._statsDebugShots >= StatsMaxDebugShots) {
    return;
  }
  this._statsDebugShots++;
  const path =
    this.storagePath +
    "/" +
    Config.recordDir +
    "/unread-" +
    tag +
    "-" +
    statsFileStamp(new Date()) +
    ".png";
  let img = null;
  try {
    img = this.dialogScreenshot(
      this.originScreenWidth,
      this.originScreenHeight,
    );
    saveImage(img, path);
    logWarn(
      "stats.unreadShotSaved",
      "Could not read a stats number; saved a screenshot",
      {
        unread: tag.split("+"),
        path,
        shot: this._statsDebugShots,
        maxShots: StatsMaxDebugShots,
        lastShot: this._statsDebugShots === StatsMaxDebugShots,
      },
    );
  } catch (e) {
    logWarn("stats.shotSaveFailed", "Could not save the stats screenshot", {
      path,
      errorText: "" + e,
    });
  } finally {
    if (img != null) {
      releaseImage(img);
    }
  }
};
function statsSkillName(skillType) {
  const name = String(
    skillType === undefined || skillType === null ? "" : skillType,
  ).replace(/[^A-Za-z0-9_.-]/g, "_");
  return name === "" ? "unknown_skill" : name;
}
const StatsDeviceIdFile = "device.id";
var gStatsDeviceTag = "";
function statsRandomHex(digits) {
  let out = "";
  for (let i = 0; i < digits; i++) {
    out += Math.floor(Math.random() * 16).toString(16);
  }
  return out;
}
function statsHexPad(value, digits) {
  let hex = Math.floor(value).toString(16);
  while (hex.length < digits) {
    hex = "0" + hex;
  }
  return hex.substring(hex.length - digits);
}
function statsHash32(text, basis) {
  let h = basis >>> 0;
  for (let i = 0; i < text.length; i++) {
    h = (h ^ text.charCodeAt(i)) >>> 0;
    h = (h + (h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24)) >>> 0;
  }
  return statsHexPad(h, 8);
}
function statsHash48(text) {
  return (
    statsHash32(text, 2166136261).substring(2) +
    statsHash32("gap.tsum.stats/" + text, 2654435761).substring(2)
  );
}
function statsShellValue(cmd) {
  let out;
  try {
    out = execute(cmd) || "";
  } catch (e) {
    return "";
  }
  out = out
    .split("\n")[0]
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/^\s+|\s+$/g, "");
  return out === "null" ? "" : out;
}
function statsDeviceTag(storagePath) {
  if (gStatsDeviceTag !== "") {
    return gStatsDeviceTag;
  }
  if (typeof getDeviceId === "function") {
    const hostId = (getDeviceId() || "").replace(/[^0-9a-f]/g, "");
    if (hostId.length === 12) {
      gStatsDeviceTag = hostId;
      return gStatsDeviceTag;
    }
  }
  const path = storagePath + "/" + Config.recordDir + "/" + StatsDeviceIdFile;
  let saved = "";
  try {
    saved = (readFile(path) || "").replace(/[^0-9a-f]/g, "");
  } catch (e) {
    saved = "";
  }
  if (saved.length === 12) {
    gStatsDeviceTag = saved;
    return gStatsDeviceTag;
  }
  const probes = [
    statsShellValue("settings get secure android_id"),
    statsShellValue("getprop ro.serialno"),
    statsShellValue("getprop ro.boot.serialno"),
    statsShellValue("getprop ro.product.model"),
    statsShellValue("getprop ro.build.fingerprint"),
  ];
  const seed = probes.join("|");
  gStatsDeviceTag =
    seed.split("|").join("") === "" ? statsRandomHex(12) : statsHash48(seed);
  try {
    writeFile(path, gStatsDeviceTag + "\n");
  } catch (e) {
    logWarn("stats.deviceIdUnsaved", "Could not save the stats device id", {
      path,
      errorText: "" + e,
    });
  }
  return gStatsDeviceTag;
}
function statsUuidV7(ms, tail, deviceTag) {
  const time = statsHexPad(ms, 12);
  const variant = "89ab".charAt(parseInt(tail.charAt(6), 16) & 3);
  return (
    time.substring(0, 8) +
    "-" +
    time.substring(8, 12) +
    "-7" +
    tail.substring(0, 3) +
    "-" +
    variant +
    tail.substring(3, 6) +
    "-" +
    deviceTag
  );
}
function statsRowId(date, deviceTag) {
  return statsUuidV7(date.getTime(), statsRandomHex(7), deviceTag);
}
function statsParseTimestamp(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(
    text || "",
  );
  if (m === null) {
    return 0;
  }
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
}
function statsBackfillId(fields, datetime, deviceTag) {
  return statsUuidV7(
    statsParseTimestamp(datetime),
    statsHash32(fields.join(","), 2166136261).substring(1),
    deviceTag,
  );
}
function statsTimestamp(date) {
  function pad(n) {
    return (n < 10 ? "0" : "") + n;
  }
  return (
    date.getUTCFullYear() +
    "-" +
    pad(date.getUTCMonth() + 1) +
    "-" +
    pad(date.getUTCDate()) +
    " " +
    pad(date.getUTCHours()) +
    ":" +
    pad(date.getUTCMinutes()) +
    ":" +
    pad(date.getUTCSeconds())
  );
}
function statsCell(value) {
  return value === null ? "" : String(value);
}
function statsCsvField(value) {
  const text = value === undefined || value === null ? "" : String(value);
  if (
    text.indexOf(",") < 0 &&
    text.indexOf('"') < 0 &&
    text.indexOf("\n") < 0 &&
    text.indexOf("\r") < 0
  ) {
    return text;
  }
  return '"' + text.split('"').join('""') + '"';
}
function statsParseCsvLine(line) {
  const fields = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line.charAt(i);
    if (quoted) {
      if (c !== '"') {
        field += c;
      } else if (line.charAt(i + 1) === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      fields.push(field);
      field = "";
    } else {
      field += c;
    }
  }
  fields.push(field);
  return fields;
}
function statsSplitLines(text) {
  const lines = [];
  if (!text) {
    return lines;
  }
  const raw = text.split("\n");
  for (let i = 0; i < raw.length; i++) {
    let line = raw[i];
    if (line.charAt(line.length - 1) === "\r") {
      line = line.substring(0, line.length - 1);
    }
    if (line !== "") {
      lines.push(line);
    }
  }
  return lines;
}
function statsCsvRow(columns, values) {
  const fields = [];
  for (let i = 0; i < columns.length; i++) {
    fields.push(statsCsvField(values[columns[i]]));
  }
  return fields.join(",");
}
function statsCsvDocument(existing, columns, values, deviceTag) {
  const lines = statsSplitLines(existing);
  const header =
    lines.length > 0 ? statsParseCsvLine(lines[0]) : columns.slice();
  const merged = header.slice();
  for (let i = 0; i < columns.length; i++) {
    let known = false;
    for (let j = 0; j < merged.length; j++) {
      if (merged[j] === columns[i]) {
        known = true;
        break;
      }
    }
    if (!known) {
      merged.push(columns[i]);
    }
  }
  if (lines.length > 0 && merged.length === header.length) {
    return lines.join("\n") + "\n" + statsCsvRow(merged, values) + "\n";
  }
  const out = [statsCsvRow(merged, statsIdentityRow(merged))];
  for (let r = 1; r < lines.length; r++) {
    const old = statsParseCsvLine(lines[r]);
    const mapped = {};
    for (let c = 0; c < header.length && c < old.length; c++) {
      mapped[header[c]] = old[c];
    }
    if (!mapped[StatsIdColumn]) {
      mapped[StatsIdColumn] = statsBackfillId(
        old,
        String(mapped.datetime || ""),
        deviceTag,
      );
    }
    out.push(statsCsvRow(merged, mapped));
  }
  out.push(statsCsvRow(merged, values));
  return out.join("\n") + "\n";
}
function statsIdentityRow(columns) {
  const row = {};
  for (let i = 0; i < columns.length; i++) {
    row[columns[i]] = columns[i];
  }
  return row;
}
function statsSettingValue(settings, key) {
  if (!settings) {
    return "";
  }
  const value = settings[key];
  if (value === undefined || value === null) {
    return "";
  }
  if (value === true) {
    return "T";
  }
  if (value === false) {
    return "F";
  }
  return String(value);
}
Tsum.prototype.writeRoundStats = function (
  date,
  seconds,
  score,
  baseCoins,
  finalCoins,
  medals,
) {
  const settings = this.roundSettings || this.settings;
  const skill = statsSkillName(settings ? settings.skillType : this.skillType);
  const path =
    this.storagePath + "/" + Config.recordDir + "/" + statsFileName(date);
  const columns = StatsBaseColumns.concat(StatsSettingColumns);
  const deviceTag = statsDeviceTag(this.storagePath);
  const values = {
    id: this.roundUid || statsRowId(date, deviceTag),
    datetime: statsTimestamp(date),
    script_version: ScriptVersion,
    skill_type: skill,
    tsum: this.myTsum,
    build: this.gameBuild(),
    duration_seconds: seconds,
    score: statsCell(score),
    base_coins: statsCell(baseCoins),
    final_coins: statsCell(finalCoins),
    medals: statsCell(medals),
  };
  for (let i = 0; i < StatsSettingColumns.length; i++) {
    values[StatsSettingColumns[i]] = statsSettingValue(
      settings,
      StatsSettingColumns[i],
    );
  }
  try {
    const existing = readFile(path);
    writeFile(path, statsCsvDocument(existing, columns, values, deviceTag));
    logInfo("stats.roundWritten", "Wrote a round to the stats CSV", {
      id: values.id,
      datetime: values.datetime,
      durationSec: seconds,
      score,
      baseCoins,
      finalCoins,
      medals,
      skill,
      tsum: this.myTsum,
      path,
    });
    this.banner("Round stats saved!", 2e3);
  } catch (e) {
    logError("stats.writeFailed", "Could not write the stats CSV", {
      path,
      errorText: "" + e,
    });
  }
};
const ReportMinIntervalMs = 3 * 60 * 1e3;
const ReportMaxPerRun = 12;
const ReportsKept = 8;
const ReportTrailVisits = 20;
const ReportTriggers = {
  ["stall.givingUp"]: true,
  ["task.watchdogRestart"]: true,
  ["play.gameOverAssumed"]: true,
  ["nav.noRoute"]: true,
};
var gReportWriting = false;
Tsum.prototype.reportsDir = function () {
  return this.storagePath + "/" + Config.recordDir + "/reports";
};
Tsum.prototype.saveReport = function (reason, note) {
  if (gReportWriting) {
    return "";
  }
  if (this._reportCount >= ReportMaxPerRun) {
    return "";
  }
  gReportWriting = true;
  try {
    return reportWrite(this, reason, note || "");
  } catch (e) {
    logWarn("report.failed", { errorText: "" + e });
    return "";
  } finally {
    gReportWriting = false;
  }
};
function reportWrite(tsum, reason, note) {
  const now = new Date();
  const id =
    statsFileStamp(now) +
    "-" +
    statsRandomHex(4) +
    "-" +
    reason.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const dir = tsum.reportsDir() + "/" + id;
  execute('mkdir -p "' + dir + '"');
  tsum._reportCount++;
  tsum._lastReportAt = Date.now();
  reportSaveImage(dir + "/screen.png", function () {
    return tsum.dialogScreenshot(
      tsum.originScreenWidth,
      tsum.originScreenHeight,
    );
  });
  reportSaveImage(dir + "/screen.scaled.png", function () {
    return tsum.screenshot();
  });
  reportPart(dir + "/screen.json", function () {
    return tsum.corpusSidecar("report");
  });
  reportPart(dir + "/report.json", function () {
    return reportManifest(tsum, id, now, reason, note);
  });
  reportPart(dir + "/log.jsonl", function () {
    return logRingLines().join("\n") + "\n";
  });
  reportCopyTrail(dir);
  reportPrune(tsum);
  logInfo("report.saved", {
    report: id,
    reason,
    reports: tsum._reportCount,
    maxPerRun: ReportMaxPerRun,
    dir,
  });
  return id;
}
function reportSaveImage(path, take) {
  let img;
  try {
    img = take();
    saveImage(img, path);
  } catch (e) {
    reportPartFailed(path, e);
  } finally {
    if (img !== undefined) {
      try {
        releaseImage(img);
      } catch (e) {}
    }
  }
}
function reportPart(path, build) {
  let text;
  try {
    text = build();
  } catch (e) {
    reportPartFailed(path, e);
    return;
  }
  try {
    writeFile(path, text);
  } catch (e) {
    reportPartFailed(path, e);
  }
}
function reportPartFailed(path, e) {
  logWarn("report.partFailed", "A report is missing one of its files", {
    file: path,
    errorText: "" + e,
  });
}
function reportCopyTrail(dir) {
  const frames = [];
  for (
    let i = 0;
    i < gPages.history.length && frames.length < Config.reportTrailFrames;
    i++
  ) {
    if (gPages.history[i].shot !== "") {
      frames.push(gPages.history[i].shot);
    }
  }
  if (frames.length === 0) {
    return;
  }
  execute('mkdir -p "' + dir + '/trail"');
  for (let i = 0; i < frames.length; i++) {
    const seq = (i < 10 ? "0" : "") + i;
    execute(
      'cp -f "' +
        frames[i] +
        '" "' +
        dir +
        "/trail/" +
        seq +
        "_" +
        reportBaseName(frames[i]) +
        '"',
    );
  }
}
function reportBaseName(path) {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? path : path.substring(slash + 1);
}
function reportPrune(tsum) {
  const dir = tsum.reportsDir();
  const listing = execute('ls -1 "' + dir + '" 2>/dev/null');
  const names = (listing || "")
    .split("\n")
    .map(function (n) {
      return n.replace(/^\s+|\s+$/g, "");
    })
    .filter(function (n) {
      return n !== "";
    })
    .sort();
  for (let i = 0; i < names.length - ReportsKept; i++) {
    execute('rm -rf "' + dir + "/" + names[i] + '"');
  }
}
function reportManifest(tsum, id, at, reason, note) {
  const visits = [];
  for (let i = 0; i < gPages.history.length && i < ReportTrailVisits; i++) {
    const visit = gPages.history[i];
    visits.push({
      page: visit.page,
      key: visit.key,
      kind: visit.kind,
      at: new Date(visit.at).toISOString(),
      heldMs: visit.leftAt === 0 ? undefined : visit.leftAt - visit.at,
      frame: visit.shot === "" ? undefined : reportBaseName(visit.shot),
    });
  }
  const manifest = {
    id,
    at: at.toISOString(),
    reason,
    note,
    script: {
      version: ScriptVersion,
      locale: tsum.settings ? tsum.settings.locale : undefined,
      build: tsum.gameBuild(),
    },
    run: {
      runId: gLogRunId === "" ? undefined : gLogRunId,
      roundId: gLogRoundId === 0 ? undefined : gLogRoundId,
      roundUid: tsum.roundUid === "" ? undefined : tsum.roundUid,
      rounds: tsum.roundNumber,
      running: tsum.isRunning,
      startupPhase: tsum.isStartupPhase,
      task:
        gTaskController === undefined ? undefined : gTaskController.runningTask,
    },
    screen: {
      page: gPages.page,
      key: gPages.key === "" ? undefined : gPages.key,
      heldMs: gPages.since === 0 ? undefined : Date.now() - gPages.since,
      trail: visits,
    },
    play: {
      skill: statsSkillName(tsum.skillType),
      skillLevel: tsum.skillLevel,
      myTsum: tsum.myTsum === "" ? undefined : tsum.myTsum,
      bubbleStrategy: tsum.bubbleStrategy,
      fever: gFever.active,
      lorcanaTransformed: gLorcana.transformed,
    },
    device: reportDevice(tsum),
    settings: tsum.settings,
  };
  try {
    return JSON.stringify(manifest, null, 2);
  } catch (e) {
    return JSON.stringify({
      id,
      at: at.toISOString(),
      reason,
      note,
      errorText: "" + e,
    });
  }
}
function reportDevice(tsum) {
  return {
    tag: statsDeviceTag(tsum.storagePath),
    model: statsShellValue("getprop ro.product.model"),
    manufacturer: statsShellValue("getprop ro.product.manufacturer"),
    android: statsShellValue("getprop ro.build.version.release"),
    fingerprint: statsShellValue("getprop ro.build.fingerprint"),
    emulator:
      statsShellValue("getprop ro.kernel.qemu") === "1" ||
      /generic|emulator|sdk|mumu|nox|ldplayer/i.test(
        statsShellValue("getprop ro.product.model") +
          " " +
          statsShellValue("getprop ro.product.device"),
      ),
    screen: { width: tsum.originScreenWidth, height: tsum.originScreenHeight },
    geometry: {
      gameOffsetX: tsum.gameOffsetX,
      gameOffsetY: tsum.gameOffsetY,
      gameWidth: tsum.gameWidth,
      gameHeight: tsum.gameHeight,
      captureGameRatio: tsum.captureGameRatio,
      resizeRatio: tsum.resizeRatio,
      playOffsetX: tsum.playOffsetX,
      playOffsetY: tsum.playOffsetY,
      playWidth: tsum.playWidth,
      playHeight: tsum.playHeight,
    },
    fps: gPages.fps,
  };
}
function reportOnLogged(event) {
  if (ts === undefined || !gRunActive || gReportWriting) {
    return;
  }
  if (ReportTriggers[event] !== true) {
    return;
  }
  if (Date.now() - ts._lastReportAt < ReportMinIntervalMs) {
    return;
  }
  ts.saveReport(event, "");
}
function reportIssue(reason, note) {
  if (!gRunActive || ts === undefined) {
    return "no run";
  }
  const id = ts.saveReport(
    reason === undefined || reason === "" ? "manual" : reason,
    note === undefined ? "" : note,
  );
  if (id === "") {
    return "not saved";
  }
  ts.banner("Report saved: " + id, 6e3);
  return id;
}
const WalkFramesPerPage = 3;
const WalkFramesPerUnknown = 12;
const WalkMaxFrames = 200;
const WalkFlushEvery = 10;
const WalkTouchPollSec = 1;
Tsum.prototype.walkthroughDir = function () {
  return this.storagePath + "/" + Config.recordDir + "/walkthrough";
};
Tsum.prototype.toLogicalXY = function (x, y) {
  return {
    x: Math.round((x + this.gameOffsetX) / this.captureGameRatio),
    y: Math.round((y + this.gameOffsetY) / this.captureGameRatio),
  };
};
Tsum.prototype.walkSaveFrame = function (seq, page) {
  const budget = page === "unknown" ? WalkFramesPerUnknown : WalkFramesPerPage;
  const taken = this._walkFrames[page] || 0;
  if (taken >= budget || this._walkFrameCount >= WalkMaxFrames) {
    return "";
  }
  let stamp = "" + seq;
  while (stamp.length < 5) {
    stamp = "0" + stamp;
  }
  const name = "walk" + stamp + "_" + page;
  const base = this.walkthroughDir() + "/" + name;
  const full = this.dialogScreenshot(
    this.originScreenWidth,
    this.originScreenHeight,
  );
  try {
    saveImage(full, base + ".png");
  } catch (e) {
    logWarn("walk.saveFailed", "Could not save a walkthrough frame", {
      file: base + ".png",
      errorText: "" + e,
    });
    return "";
  } finally {
    releaseImage(full);
  }
  const scaled = this.screenshot();
  try {
    saveImage(scaled, base + ".scaled.png");
  } catch (e) {
    logWarn("walk.saveFailed", "Could not save a walkthrough frame", {
      file: base + ".scaled.png",
      errorText: "" + e,
    });
  } finally {
    releaseImage(scaled);
  }
  try {
    writeFile(base + ".json", this.corpusSidecar("walk"));
  } catch (e) {
    logWarn("walk.saveFailed", "Could not save a walkthrough frame", {
      file: base + ".json",
      errorText: "" + e,
    });
  }
  this._walkFrames[page] = taken + 1;
  this._walkFrameCount++;
  return name;
};
Tsum.prototype.walkCurrentVisit = function () {
  return this._walkVisits.length === 0
    ? undefined
    : this._walkVisits[this._walkVisits.length - 1];
};
Tsum.prototype.walkRecordTap = function (point) {
  const visit = this.walkCurrentVisit();
  if (visit === undefined) {
    return;
  }
  const logical = this.toLogicalXY(point.x, point.y);
  visit.taps.push({
    x: Math.round(point.x),
    y: Math.round(point.y),
    lx: logical.x,
    ly: logical.y,
    ms: Date.now() - visit.at,
  });
  logInfo("walk.tap", { page: visit.page, x: logical.x, y: logical.y });
};
Tsum.prototype.walkEnterPage = function (match) {
  const page = match === null ? "unknown" : match.page.name;
  const current = this.walkCurrentVisit();
  if (current !== undefined && current.page === page) {
    return;
  }
  const now = Date.now();
  if (current !== undefined) {
    current.ms = now - current.at;
    current.to = page;
  }
  const seq = this._walkVisits.length;
  this._walkVisits.push({
    seq,
    page,
    key: match === null ? "" : match.key,
    at: now,
    ms: 0,
    taps: [],
    to: "",
    frame: this.walkSaveFrame(seq, page),
  });
  logInfo("walk.page", {
    page,
    seq,
    from: current === undefined ? undefined : current.page,
    taps: current === undefined ? undefined : current.taps.length,
  });
  if (this._walkVisits.length % WalkFlushEvery === 0) {
    this.walkFlush();
  }
};
Tsum.prototype.walkFlush = function () {
  const session = {
    session: this._walkSession,
    startedAt: this._walkStartedAt,
    screen: { width: this.originScreenWidth, height: this.originScreenHeight },
    captureGameRatio: this.captureGameRatio,
    gameOffsetX: this.gameOffsetX,
    gameOffsetY: this.gameOffsetY,
    visits: this._walkVisits,
  };
  try {
    writeFile(
      this.walkthroughDir() + "/" + this._walkSession + ".json",
      JSON.stringify(session),
    );
  } catch (e) {
    logWarn("walk.saveFailed", "Could not write the walkthrough session", {
      file: this._walkSession,
      errorText: "" + e,
    });
  }
};
Tsum.prototype.taskWalkthrough = function () {
  this._walkVisits = [];
  this._walkFrames = {};
  this._walkFrameCount = 0;
  this._walkStartedAt = Date.now();
  this._walkSession = "walk_" + this._walkStartedAt;
  execute("mkdir -p " + this.walkthroughDir());
  logInfo("walk.start");
  this.walkEnterPage(gPages.sweep(1, 1e3));
  while (this.isRunning) {
    const touch = this.pollTouchDown(WalkTouchPollSec);
    if (touch !== null) {
      this.walkRecordTap(touch);
    }
    this.walkEnterPage(gPages.sweep(1, 300));
  }
  const last = this.walkCurrentVisit();
  if (last !== undefined && last.ms === 0) {
    last.ms = Date.now() - last.at;
  }
  this.walkFlush();
  logInfo("walk.done", {
    visits: this._walkVisits.length,
    frames: this._walkFrameCount,
    session: this._walkSession,
  });
};
var ForecastActingBands = ["guard", "dismiss", "navigate"];
var gForecastGraph = null;
var gForecastDistances = {};
var gForecastLast = "";
function forecastWouldAct(sub, event) {
  if (sub.acts !== undefined) {
    return sub.acts(event);
  }
  return ForecastActingBands.indexOf(sub.category) !== -1;
}
function forecastSteps(event) {
  const queue = gPages.plan(event.page, event.goal, event.changed);
  const steps = [];
  let actor = null;
  for (let i = 0; i < queue.length; i++) {
    const sub = queue[i];
    let outcome;
    if (actor !== null) {
      outcome = sub.category === "notify" ? "passes" : "skipped";
    } else if (forecastWouldAct(sub, event)) {
      outcome = "acts";
      actor = sub;
    } else {
      outcome = "passes";
    }
    steps.push({ id: sub.id, category: sub.category, outcome });
  }
  return { steps, actor };
}
function forecastTaskRow(task, at) {
  return {
    name: task.name,
    dueInMs: task.lastRunTime === 0 ? 0 : task.lastRunTime + task.interval - at,
    intervalMs: task.interval,
    priority: task.priority,
  };
}
function forecastTasks(now) {
  const controller = gTaskController;
  if (controller === undefined) {
    return [];
  }
  const at = now === undefined ? Date.now() : now;
  const due = controller.dueTasks(at);
  const later = [];
  for (const name in controller.tasks) {
    const task = controller.tasks[name];
    if (due.indexOf(task) === -1) {
      later.push(task);
    }
  }
  later.sort(function (a, b) {
    const gap = a.lastRunTime + a.interval - (b.lastRunTime + b.interval);
    if (gap !== 0) {
      return gap;
    }
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  const out = [];
  for (let i = 0; i < due.length; i++) {
    out.push(forecastTaskRow(due[i], at));
  }
  for (let i = 0; i < later.length; i++) {
    out.push(forecastTaskRow(later[i], at));
  }
  return out;
}
function forecastAnchorAt(def, anchor) {
  switch (anchor) {
    case "back":
      return def.back;
    case "next":
      return def.next;
    case "tsums":
      return def.tsums;
    case "store":
      return def.store;
    case "mail":
      return def.mail;
    case "home":
      return def.home;
    default:
      return undefined;
  }
}
function forecastGraph() {
  if (gForecastGraph !== null) {
    return gForecastGraph;
  }
  const graph = {};
  const add = function (from, route) {
    const edges = graph[from];
    if (edges === undefined) {
      graph[from] = [route];
      return;
    }
    const key = forecastRouteKey(route);
    for (let i = 0; i < edges.length; i++) {
      if (forecastRouteKey(edges[i]) === key) {
        return;
      }
    }
    edges.push(route);
  };
  for (const key in Page) {
    const def = Page[key];
    for (const anchor in AnchorRoutes) {
      if (forecastAnchorAt(def, anchor) !== undefined) {
        add(def.name, AnchorRoutes[anchor]);
      }
    }
  }
  for (const page in PageRoutes) {
    const declared = PageRoutes[page];
    for (let i = 0; declared !== undefined && i < declared.length; i++) {
      add(page, declared[i]);
    }
  }
  const ends = roundOverPages();
  for (let i = 0; i < ends.length; i++) {
    add("GamePlaying", { via: "", to: ends[i], source: "handler" });
  }
  gForecastGraph = graph;
  return graph;
}
function forecastDistances(goal) {
  if (goal === "") {
    return {};
  }
  const cached = gForecastDistances[goal];
  if (cached !== undefined) {
    return cached;
  }
  const graph = forecastGraph();
  const inbound = {};
  for (const from in graph) {
    const edges = graph[from];
    for (let i = 0; edges !== undefined && i < edges.length; i++) {
      const to = edges[i].to;
      if (to === undefined) {
        continue;
      }
      const preds = inbound[to];
      if (preds === undefined) {
        inbound[to] = [from];
      } else {
        preds.push(from);
      }
    }
  }
  const dist = {};
  dist[goal] = 0;
  let frontier = [goal];
  let depth = 0;
  while (frontier.length > 0) {
    depth++;
    const next = [];
    for (let i = 0; i < frontier.length; i++) {
      const preds = inbound[frontier[i]];
      for (let p = 0; preds !== undefined && p < preds.length; p++) {
        if (dist[preds[p]] === undefined) {
          dist[preds[p]] = depth;
          next.push(preds[p]);
        }
      }
    }
    frontier = next;
  }
  gForecastDistances[goal] = dist;
  return dist;
}
function forecastPath(from, goal) {
  if (goal === "") {
    return [];
  }
  if (from === goal) {
    return [from];
  }
  const dist = forecastDistances(goal);
  let hops = dist[from];
  if (hops === undefined) {
    return [];
  }
  const graph = forecastGraph();
  const path = [from];
  let at = from;
  while (at !== goal) {
    const edges = graph[at];
    let step;
    for (
      let i = 0;
      edges !== undefined && i < edges.length && step === undefined;
      i++
    ) {
      const to = edges[i].to;
      if (to !== undefined && dist[to] === hops - 1) {
        step = to;
        hops--;
      }
    }
    if (step === undefined) {
      return [];
    }
    path.push(step);
    at = step;
  }
  return path;
}
function forecastRoutes(event) {
  const dist = forecastDistances(event.goal);
  const here = dist[event.page];
  const out = [];
  const seen = {};
  const take = function (route, at) {
    const key = forecastRouteKey(route);
    if (seen[key]) {
      return;
    }
    seen[key] = true;
    const to = route.to;
    const reach = to === undefined ? undefined : dist[to];
    out.push({
      via: route.via,
      to,
      source: route.source,
      at,
      advances: reach !== undefined && (here === undefined || reach < here),
    });
  };
  const declared = PageRoutes[event.page];
  for (let i = 0; declared !== undefined && i < declared.length; i++) {
    const route = declared[i];
    const at =
      event.def === null ? undefined : forecastAnchorAt(event.def, route.via);
    if (
      at === undefined &&
      event.def !== null &&
      AnchorRoutes[route.via] !== undefined
    ) {
      continue;
    }
    take(route, at);
  }
  if (event.def !== null) {
    for (const anchor in AnchorRoutes) {
      const at = forecastAnchorAt(event.def, anchor);
      if (at !== undefined) {
        take(AnchorRoutes[anchor], at);
      }
    }
    take({ via: "back", source: "anchor" }, event.def.back);
  }
  if (event.page === "GamePlaying") {
    const ends = roundOverPages();
    for (let i = 0; i < ends.length; i++) {
      take({ via: "", to: ends[i], source: "handler" }, undefined);
    }
  }
  out.sort(function (a, b) {
    if (a.advances !== b.advances) {
      return a.advances ? -1 : 1;
    }
    return forecastSourceRank(a.source) - forecastSourceRank(b.source);
  });
  return out;
}
function forecastRouteKey(route) {
  return route.via === "" ? ">" + route.to : route.via;
}
function forecastSourceRank(source) {
  if (source === "handler") {
    return 0;
  }
  return source === "anchor" ? 1 : 2;
}
function forecastNow(event) {
  const queue = forecastSteps(event);
  const routes = forecastRoutes(event);
  const actor = queue.actor;
  let intent = null;
  const takes = actor === null ? undefined : actor.takes;
  for (
    let i = 0;
    takes !== undefined && i < routes.length && intent === null;
    i++
  ) {
    if (routes[i].via === takes) {
      intent = routes[i];
    }
  }
  return {
    steps: queue.steps,
    actor: actor === null ? "" : actor.id,
    tasks: forecastTasks(),
    routes,
    intent,
    previous: event.previous,
    page: event.page,
    goal: event.goal,
    path: forecastPath(event.page, event.goal),
  };
}
function forecastEmit(event) {
  if (!Config.debugLogs) {
    return;
  }
  const forecast = forecastNow(event);
  const next = forecast.intent;
  const signature =
    forecast.page +
    "|" +
    forecast.goal +
    "|" +
    forecast.actor +
    "|" +
    (next === null ? "" : next.via) +
    "|" +
    event.stoppedBy;
  if (signature === gForecastLast) {
    return;
  }
  gForecastLast = signature;
  logDebug("forecast.state", {
    page: forecast.page,
    previous: forecast.previous,
    goal: forecast.goal === "" ? undefined : forecast.goal,
    actor: forecast.actor === "" ? undefined : forecast.actor,
    stoppedBy: event.stoppedBy === "" ? undefined : event.stoppedBy,
    nextVia: next === null ? undefined : next.via,
    nextPage: next === null ? undefined : next.to,
    steps: function () {
      return forecast.steps;
    },
    tasks: function () {
      return forecast.tasks;
    },
    routes: function () {
      return forecast.routes;
    },
    intent: function () {
      return forecast.intent === null ? undefined : forecast.intent;
    },
    path: function () {
      return forecast.path;
    },
  });
}
const PanelGoneSettleMs = 2e3;
const ScreenChangeSettleMs = 3e3;
const ShortSettleMs = 1500;
gPages.subscribe({
  id: "observe.startupPhase",
  category: "observe",
  what:
    "The root warning means the game is coming up (or has just been restarted), " +
    "so the navigation loops go back to their slower startup timings.",
  pages: ["RootDetection"],
  every: true,
  steps: [
    {
      do: "call",
      name: "enterStartupPhase",
      run: function () {
        this.isStartupPhase = true;
      },
    },
  ],
});
gPages.subscribe({
  id: "observe.leftStartup",
  category: "observe",
  what:
    "Any of the screens that only exist once the game is fully up ends the " +
    "startup phase, which is what stops the navigation loops from waiting five " +
    "seconds a round for event windows that are no longer arriving.",
  pages: pagesWithRole("gameUp"),
  every: true,
  steps: [
    {
      do: "call",
      name: "leaveStartupPhase",
      run: function () {
        this.isStartupPhase = false;
      },
    },
  ],
});
gPages.subscribe({
  id: "record.feverTime",
  category: "record",
  what:
    "Keep the fever state up to date, and broadcast a fever starting or ending. " +
    "A fever is a mode of the board rather than a screen of its own, so nothing " +
    "else in this file can report it -- see src/fever.ts.",
  pages: allPages(),
  every: true,
  steps: [
    {
      do: "call",
      name: "gFever.update",
      run: function (event) {
        gFever.update(this, event.page);
      },
    },
  ],
});
gPages.subscribe({
  id: "record.corpusUnknown",
  category: "record",
  what:
    "Keep an unrecognised screen before anything taps it. By definition nothing " +
    "in the table matched, so this is the single best source of corpus frames -- " +
    "and the escape below is about to change what is on display.",
  pages: ["unknown"],
  every: false,
  steps: [
    {
      do: "call",
      name: "saveCorpusFrame",
      run: function () {
        this.saveCorpusFrame("unknown");
      },
    },
  ],
});
gPages.subscribe({
  id: "record.baseCoins",
  category: "record",
  what:
    "Read the in-game coin counter off the level-up screen. The board goes on " +
    "paying out after the round timer stops, and this is the first screen that is " +
    "certainly after that -- so it is where the counter first holds the round's " +
    "figure, and it holds it there for seconds rather than frames.",
  pages: ["TsumLevelUp"],
  every: true,
  steps: [
    {
      do: "call",
      name: "sampleBaseCoins",
      run: function () {
        this.sampleBaseCoins();
      },
    },
  ],
});
gPages.subscribe({
  id: "record.myTsumLevelCap",
  category: "record",
  what:
    "Read whether the level-up screen shows the MyTsum at its level cap -- the " +
    "padlock on its card, where the others draw an EXP bar -- so the round " +
    "can be followed by one trip to the collection to raise it. Only the " +
    "trigger: the collection page is where the offer is checked before coins go.",
  pages: ["TsumLevelUp"],
  every: true,
  steps: [
    {
      do: "call",
      name: "noteLevelUpMyTsumCap",
      run: function () {
        this.noteLevelUpMyTsumCap();
      },
    },
  ],
});
gPages.subscribe({
  id: "record.myTsum",
  category: "record",
  what:
    "Read which tsum is selected off the thumbnail in the pre-round screen's " +
    "lower-right button, so the round about to be played can be attributed to it " +
    "in the stats CSV and named on the floating banner. Matched against a library " +
    "rebuilt from the sprite art the game itself ships, so the comparison is against " +
    "the same drawing rather than a photograph of it.",
  pages: ["StartPage"],
  every: false,
  steps: [
    {
      do: "call",
      name: "identifyMyTsum",
      run: function () {
        this.identifyMyTsum();
      },
    },
  ],
});
gPages.subscribe({
  id: "record.tallyRow",
  category: "record",
  what:
    "Read the score tally's button row -- out yet, with a medals row, with Play " +
    "-- off one fresh frame into `tallyRow`, for the count-up tap, the Play " +
    "shortcut and the stats read to share rather than capture three times over.",
  pages: ["ScorePage"],
  every: true,
  steps: [
    {
      do: "call",
      name: "readTallyRow",
      run: function () {
        this.readTallyRow();
      },
    },
  ],
});
gPages.subscribe({
  id: "guard.rootDetection",
  category: "guard",
  what:
    "Dismiss the root warning wherever it appears. It is an Android dialog laid " +
    "out in device pixels, so it is found and pressed structurally; the " +
    "coordinates recorded for whichever variant matched are passed only as a " +
    "last-resort hint, because they belong to one emulator and dpi.",
  pages: ["RootDetection"],
  every: true,
  steps: [
    {
      do: "call",
      name: "dismissSystemDialog",
      run: function (event) {
        this.dismissSystemDialog(
          event.def === null ? undefined : event.def.next,
        );
      },
    },
  ],
});
gPages.subscribe({
  id: "dismiss.magicalTime",
  category: "dismiss",
  what:
    "Cancel the offer to play on. OK spends a time ticket and, once those run " +
    "out, rubies -- and the offer also stands between the round and the score " +
    "page, so leaving it up costs the round's statistics as well.",
  pages: ["MagicalTime"],
  every: true,
  steps: [
    {
      do: "log",
      event: "play.magicalTimeCancelled",
      message: "Magical Time offered, cancelling",
    },
    { do: "tap", anchor: "back" },
    { do: "sleep", ms: 500 },
  ],
});
gPages.subscribe({
  id: "dismiss.highScore",
  category: "dismiss",
  what:
    "Close the new-record panel. Like the Magical Time offer it stands between " +
    "the round and the score page, and it waits for input -- so left alone it " +
    "holds the tally behind it until whatever is waiting for that gives up.",
  pages: ["HighScore"],
  every: true,
  steps: [
    {
      do: "log",
      event: "page.highScore.closing",
      message: "New record panel, closing it",
    },
    { do: "tap", anchor: "back" },
    { do: "settle", ms: PanelGoneSettleMs },
  ],
});
gPages.subscribe({
  id: "dismiss.accountLevelUp",
  category: "dismiss",
  what:
    "Close the rank-up panel. The player levelling up drops this over the score " +
    "tally a moment after the tally appears, and like the new-record panel it " +
    "waits for input -- so the round's score and coins stay behind it until " +
    "something presses Close.",
  pages: ["AccountLevelUp"],
  every: true,
  steps: [
    {
      do: "log",
      event: "page.accountLevelUp.closing",
      message: "Account level up, closing the panel",
    },
    { do: "tap", anchor: "back" },
    { do: "settle", ms: PanelGoneSettleMs },
  ],
});
gPages.subscribe({
  id: "dismiss.eventMain",
  category: "dismiss",
  what:
    "Press Close on the event's own page. Tapping the event's result " +
    "overlay away (waitForScorePage does that blind: the overlay is event " +
    "art) lands here, one screen further from the score tally the round is " +
    "waiting to read, and Close is what puts the tally back in front.",
  pages: ["EventMain"],
  every: true,
  steps: [
    {
      do: "log",
      event: "page.eventMain.closing",
      message: "Event page, pressing Close",
    },
    { do: "tap", anchor: "back" },
    { do: "settle", ms: PanelGoneSettleMs },
  ],
});
gPages.subscribe({
  id: "dismiss.eventCardReveal",
  category: "dismiss",
  what:
    "Tap the event's card reveal on. It is put up at the event's milestones " +
    "on the way back to the tally and waits for input; the gift dialog it " +
    "leads to has a handler of its own.",
  pages: ["EventCardReveal"],
  every: true,
  steps: [
    {
      do: "log",
      event: "page.eventCardReveal.closing",
      message: "Event card reveal, tapping it on",
    },
    { do: "tap", anchor: "back" },
    { do: "settle", ms: PanelGoneSettleMs },
  ],
});
gPages.subscribe({
  id: "dismiss.eventGift",
  category: "dismiss",
  what:
    "Press Close on the GET! gift dialog. The game's generic reward dialog, " +
    "so it is closed wherever it shows, event or not -- the gift itself waits " +
    "in the mailbox for the mail sweep.",
  pages: ["EventGift"],
  every: true,
  steps: [
    {
      do: "log",
      event: "page.eventGift.closing",
      message: "Gift dialog, pressing Close",
    },
    { do: "tap", anchor: "back" },
    { do: "settle", ms: PanelGoneSettleMs },
  ],
});
function tallyCountingUp(event) {
  return (
    !event.ts.tallyRow.buttons &&
    event.at - event.ts.tallySkipTapAt >= StatsSkipTapMs
  );
}
gPages.subscribe({
  id: "dismiss.tallyCountUp",
  category: "dismiss",
  what:
    "Tap the score tally through its count-up. The game counts the score and " +
    "coins up from zero and holds the button row back until it has finished, " +
    "and any tap on the panel skips to the final figures with the row -- so " +
    "Play or Close comes sooner, whether or not the round's stats are being " +
    "read. The spot is the panel's number rows, inert once the row is out.",
  pages: ["ScorePage"],
  every: true,
  after: ["record.tallyRow"],
  acts: tallyCountingUp,
  steps: [
    {
      do: "call",
      name: "markTallySkipTap",
      run: function () {
        this.tallySkipTapAt = Date.now();
        this.tallySkipTaps++;
      },
    },
    {
      do: "log",
      event: "page.scorePage.skipping",
      message: "Score tally counting up, tapping it on",
    },
    { do: "tapAt", at: StatsBlindTapSpot },
    { do: "settle", ms: ShortSettleMs },
  ],
});
gPages.subscribe({
  id: "dismiss.notEnoughCoins",
  category: "dismiss",
  what:
    "Cancel the offer to trade Rubies for Coins, wherever it comes up. Nothing " +
    "in this project may spend the player's Rubies, and the Box Buying sweep " +
    "is only one of the ways the game can ask -- so the refusal lives here as " +
    "well as in that flow, and the page's `next` anchor is Cancel too, so no " +
    "generic mover can press the other button either.",
  pages: ["NotEnoughCoins"],
  every: true,
  steps: [
    {
      do: "log",
      event: "box.noCoins",
      message: "Not enough Coins, pressing Cancel",
    },
    { do: "tap", anchor: "back" },
    { do: "settle", ms: PanelGoneSettleMs },
  ],
});
function pauseMenuIsInTheWay(event) {
  return event.goal === "" || event.goal === "GamePlaying";
}
gPages.subscribe({
  id: "dismiss.resumeGame",
  category: "dismiss",
  what:
    "Press Continue on the game's own pause menu. It stands between the script " +
    "and the board it was playing, and the script did not necessarily open it: " +
    "the host presses Pause for the user through `onPause`, so a round comes " +
    "back from a script pause through here.",
  pages: ["GamePause"],
  every: true,
  acts: pauseMenuIsInTheWay,
  steps: [
    {
      do: "log",
      event: "page.gamePause.resuming",
      message: "Pause menu, pressing Continue",
    },
    { do: "tap", anchor: "next" },
    { do: "sleep", ms: 500 },
  ],
});
function navTransientLeft(event) {
  return event.remainingMs > 0;
}
function navHasTsums(event) {
  return event.def !== null && event.def.tsums !== undefined;
}
function navHasMail(event) {
  return event.def !== null && event.def.mail !== undefined;
}
function navHasHome(event) {
  return event.def !== null && event.def.home !== undefined;
}
function navHasStore(event) {
  return event.def !== null && event.def.store !== undefined;
}
function navTallyVisitAt(event) {
  return event.at - event.age;
}
var gTallyPlayPressedAt = 0;
function navTallyPlayDrawn(event) {
  if (gTallyPlayPressedAt === navTallyVisitAt(event)) {
    return false;
  }
  return event.ts.tallyRow.play;
}
gPages.subscribe({
  id: "nav.wait.transient",
  category: "navigate",
  order: 100,
  what:
    "Sit out a page that dismisses itself rather than tapping it. This is the " +
    "whole reason pages are classified: a tap aimed at a transient page lands " +
    "after it has gone, on whatever replaced it.",
  pages: pagesOfKind("transient"),
  every: true,
  acts: navTransientLeft,
  steps: [{ do: "waitOut" }],
});
gPages.subscribe({
  id: "nav.move.tallyToGame",
  category: "navigate",
  order: 60,
  what:
    "From the score tally, Play opens the pre-round screen directly, saving the hop " +
    "through the hub between one round and the next. Only when the button can be " +
    "seen, and only once per tally: a round played in a point battle ends on a tally " +
    "with one centred Close and no Play, and anything this does not press lands on " +
    "nav.move.exit below, which closes to the hub as before.",
  pages: ["ScorePage"],
  goals: ["GamePlaying"],
  every: true,
  after: ["record.tallyRow"],
  acts: navTallyPlayDrawn,
  steps: [
    {
      do: "call",
      name: "markTallyPlayPressed",
      run: function (event) {
        gTallyPlayPressedAt = navTallyVisitAt(event);
      },
    },
    { do: "tap", anchor: "next" },
    { do: "settle", ms: ScreenChangeSettleMs },
  ],
});
gPages.subscribe({
  id: "nav.move.friendToGame",
  category: "navigate",
  order: 60,
  what: "From the friend hub, Play opens the pre-round screen.",
  pages: ["FriendPage"],
  goals: ["GamePlaying"],
  every: true,
  steps: [
    { do: "tap", anchor: "next" },
    { do: "settle", ms: ScreenChangeSettleMs },
  ],
});
gPages.subscribe({
  id: "nav.move.startToGame",
  category: "navigate",
  order: 60,
  what:
    "Set the bonus items the settings asked for, open the round, then start it. " +
    "The round is opened here rather than on the board so `round.start` goes out " +
    "with the items still in frame -- a recorder listening for it opens on what " +
    "the round is being played with. The wait afterwards watches the pre-round " +
    "screen leave and the board arrive, so the next poll neither reads the round " +
    "fading in as this screen and checks the items all over again, nor sits out " +
    "a flat five seconds for a board that came up in two.",
  pages: ["StartPage"],
  goals: ["GamePlaying"],
  after: ["observe.leftStartup"],
  every: true,
  steps: [
    { do: "settle", ms: ShortSettleMs },
    {
      do: "call",
      name: "checkGameItem",
      run: function () {
        this.checkGameItem();
      },
    },
    {
      do: "call",
      name: "openRound",
      run: function () {
        this.openRound();
      },
    },
    { do: "tapAt", at: Button.outStart, name: "outStart" },
    {
      do: "call",
      name: "awaitRoundStart",
      run: function () {
        this.awaitRoundStart();
      },
    },
  ],
});
gPages.subscribe({
  id: "nav.move.toTsums",
  category: "navigate",
  order: 60,
  what:
    "Any screen carrying a `tsums` anchor has a route straight into the " +
    "collection, so take it rather than backing out one screen at a time.",
  pages: pagesWithAnchor("tsums"),
  goals: ["TsumsPage"],
  every: true,
  acts: navHasTsums,
  steps: [
    { do: "tap", anchor: "tsums" },
    { do: "settle", ms: ScreenChangeSettleMs },
  ],
});
gPages.subscribe({
  id: "nav.move.toMail",
  category: "navigate",
  order: 60,
  what:
    "Any screen carrying a `mail` anchor has the mailbox icon on it, so open the " +
    "mailbox directly rather than backing out to the hub and hoping.",
  pages: pagesWithAnchor("mail"),
  goals: ["MailBox"],
  every: true,
  acts: navHasMail,
  steps: [
    { do: "tap", anchor: "mail" },
    { do: "settle", ms: ScreenChangeSettleMs },
  ],
});
gPages.subscribe({
  id: "nav.move.toHome",
  category: "navigate",
  order: 60,
  what:
    "The left rail is on every tab of the hub, so the Home tab is one tap " +
    "from any of them. The heart sweep goes through here between its two halves: " +
    "reopening the ranking is what puts our own row back in view.",
  pages: pagesWithAnchor("home"),
  goals: ["ProfilePage"],
  every: true,
  acts: navHasHome,
  steps: [
    { do: "tap", anchor: "home" },
    { do: "settle", ms: ScreenChangeSettleMs },
  ],
});
gPages.subscribe({
  id: "nav.move.toStore",
  category: "navigate",
  order: 60,
  what:
    "The collection carries the Tsum Tsum Store button, so take it rather than " +
    "backing out towards it. The Box Buying sweep is what asks for the store, " +
    "and `NavPlans.TsumTsumStorePage` is what routes it via the collection.",
  pages: pagesWithAnchor("store"),
  goals: ["TsumTsumStorePage"],
  every: true,
  acts: navHasStore,
  steps: [
    { do: "tap", anchor: "store" },
    { do: "settle", ms: ScreenChangeSettleMs },
  ],
});
gPages.subscribe({
  id: "nav.move.closePage",
  category: "navigate",
  order: 40,
  what:
    "The standard close button at centre bottom, plus the second tap that clears " +
    "the panel some of these screens leave behind.",
  pages: ["ClosePage"],
  every: true,
  steps: [
    { do: "tap", anchor: "back" },
    { do: "tapAt", at: { x: 310, y: 1588 - 140 } },
    { do: "settle", ms: ShortSettleMs },
  ],
});
gPages.subscribe({
  id: "nav.move.unknown",
  category: "navigate",
  order: 30,
  what:
    "Blind escape from a screen nothing fingerprinted: look for a native dialog " +
    "first, then work through the cancel and close buttons the game reuses.",
  pages: ["unknown"],
  after: ["record.corpusUnknown"],
  every: true,
  steps: [
    {
      do: "call",
      name: "exitUnknownPage",
      run: function () {
        this.exitUnknownPage();
      },
    },
  ],
});
gPages.subscribe({
  id: "nav.move.exit",
  category: "navigate",
  order: 0,
  what:
    "Leave a page by the way it was entered -- its `back` -- where the page " +
    "declares that as its way out (`PageRoutes`). Last in the band, so anything " +
    "that knows better has already had its turn. A page with no declared exit is " +
    "not tapped: `navigate` reports it and the stall guard takes it from there.",
  pages: pagesWithDeclaredExit(),
  every: true,
  steps: [
    { do: "tap", anchor: "back" },
    { do: "settle", ms: ShortSettleMs },
  ],
});
gPages.subscribe({
  id: "notify.trail",
  category: "notify",
  what:
    "Log the last few screens with how long each was up, and who claimed this one. " +
    "Debug only -- this is the history stack in one line, and it is what a report of " +
    '"it got stuck" is usually missing.',
  pages: allPages(),
  steps: [
    {
      do: "call",
      name: "gPages.trail",
      run: function (event) {
        logDebug("page.trail", {
          trail: gPages.trail(),
          handledBy: event.stoppedBy === "" ? undefined : event.stoppedBy,
        });
      },
    },
  ],
});
gPages.subscribe({
  id: "notify.forecast",
  category: "notify",
  what:
    "Write what the script is about to do next: which subscription is expected to act " +
    "on this frame, which task the scheduler runs after this one, and the ways off this " +
    "screen with where each leads. Debug only and deduplicated -- see src/forecast.ts. " +
    "It fires on every look rather than only on a change, so a navigation loop tapping " +
    "the same screen is visible as the loop it is.",
  pages: allPages(),
  every: true,
  steps: [
    {
      do: "call",
      name: "forecastEmit",
      run: function (event) {
        forecastEmit(event);
      },
    },
  ],
});
gPages.validate();
let gRunActive = false;
let gWalkthroughRun = false;
let gStopRequested = false;
const StopWaitMs = 20 * 1e3;
function start(settings) {
  const logs = logStringsFor(settings.locale);
  logSetMessages(logs);
  if (gRunActive) {
    stop();
    if (gRunActive) {
      logWarn("run.startBusy");
      return;
    }
  }
  gStopRequested = false;
  logBeginRun();
  emitScriptEvent("run.started", {
    version: ScriptVersion,
    skill: statsSkillName(settings.skillType),
    locale: settings.locale,
  });
  try {
    buildRun(settings, logs);
    const controller = gTaskController;
    if (controller === undefined) {
      return;
    }
    sleep(50);
    if (!gStopRequested) {
      controller.start();
    }
  } finally {
    endRun();
  }
  logInfo("task.loopStopped");
}
function buildRun(settings, logs) {
  ts = new Tsum(settings.specialScreenRatio, logs);
  gRunActive = true;
  ts.settings = settings;
  logInfo("run.start", { language: settings.locale || "en-US" });
  ts.debug = settings.debugGame;
  ts.collectUnknownScreens = settings.collectUnknownScreens;
  ts.bonus5to4 = settings.bonus5to4;
  if (ts.bonus5to4) {
    ts.uniqueTsumCount = 4;
  }
  ts.prioritizeMyTsum = settings.prioritizeMyTsum;
  ts.autoLaunch = settings.autoLaunchApp;
  ts.scoreItem = settings.bonusScore;
  ts.coinItem = settings.bonusCoin;
  ts.expItem = settings.bonusExp;
  ts.timeItem = settings.bonusTime;
  ts.bubbleItem = settings.bonusBubble;
  ts.comboItem = settings.bonusCombo;
  ts.receiveSecondItem = settings.receiveHeartsSkipFirst;
  ts.sentToZero = settings.sendHeartsToZeroScore;
  ts.receiveCheckLimit = settings.mailOpenMax;
  ts.bubbleStrategy = settings.bubbleStrategy;
  ts.holdBubblesLastFeverSec =
    typeof settings.holdBubblesLastFeverSec === "number"
      ? settings.holdBubblesLastFeverSec
      : 0;
  ts.skillInterval = settings.skillWaitingTime * 1e3;
  ts.skillSettleMs =
    typeof settings.skillSettleMs === "number" && settings.skillSettleMs > 0
      ? settings.skillSettleMs
      : 0;
  ts.skillReactivationMs =
    typeof settings.skillReactivationTenths === "number" &&
    settings.skillReactivationTenths > 0
      ? settings.skillReactivationTenths * 100
      : 0;
  ts.skillLevel = settings.skillLevel;
  ts.skillType = settings.skillType;
  ts.trackRoundStats = settings.trackRoundStats;
  if (ts.trackRoundStats && typeof publishStats === "function") {
    const pattern = Config.recordDir + "/stats_*.csv";
    publishStats(pattern);
    logInfo("stats.publishing", "Handed the round stats to the host to send", {
      pattern,
    });
  }
  ts.skillAutoTap = settings.skillAutoTap;
  ts.lorcanaCard = settings.lorcanaCard === true;
  ts.unlockLevelHoursWait = settings.unlockLevelHoursWait;
  ts.autoUnlockMyTsumLevel = settings.autoUnlockMyTsumLevel === true;
  ts.buyBoxType = settings.buyBoxType || "premium";
  ts.buyBoxSize = settings.buyBoxSize || "one";
  ts.buyBoxMaxPurchases =
    typeof settings.buyBoxMaxPurchases === "number"
      ? settings.buyBoxMaxPurchases
      : 0;
  ts.roundDelayMs =
    typeof settings.roundDelayMinutes === "number" &&
    settings.roundDelayMinutes > 0
      ? Math.round(settings.roundDelayMinutes) * 60 * 1e3
      : 0;
  ts.maxRoundMs =
    typeof settings.maxRoundMinutes === "number" && settings.maxRoundMinutes > 0
      ? Math.round(settings.maxRoundMinutes) * 60 * 1e3
      : 0;
  ts.maxRoundAction = settings.maxRoundAction === "stop" ? "stop" : "coast";
  ts.stopAfterGames =
    typeof settings.stopAfterGames === "number" && settings.stopAfterGames > 0
      ? Math.round(settings.stopAfterGames)
      : 0;
  ts.stopAfterAction = stopAfterActionOf(settings.stopAfterAction);
  ts.sendHearts = settings.sendHeartsAuto;
  ts.receiveOneByOne = settings.receiveHeartsOneByOne;
  ts.keepRuby = settings.receiveHeartsSkipRuby;
  ts.skipMedals = settings.receiveHeartsSkipMedals;
  ts.sendHeartMaxDuring = settings.sendHeartsMaxRuntime * 60 * 1e3;
  ts.useFan = settings.useFan;
  if (
    typeof settings.maxChainsPerScan === "number" &&
    settings.maxChainsPerScan >= 1
  ) {
    ts.maxChainsPerScan = settings.maxChainsPerScan;
  }
  const yOffset = ts.receiveSecondItem ? MailList.rowPitch : 0;
  Button.outReceiveOne.y = Button.outReceiveOneBase.y + yOffset;
  Button.outReceiveOneRuby.y = Button.outReceiveOneRubyBase.y + yOffset;
  Button.outReceiveOneAd.y = Button.outReceiveOneAdBase.y + yOffset;
  Button.outReceiveOneMedal.y = Button.outReceiveOneMedalBase.y + yOffset;
  ts.readRecord();
  if (ts.record["hearts_count"] === undefined) {
    ts.record["hearts_count"] = { receivedCount: 0, sentCount: 0 };
  }
  Config.debugLogs = settings.debugLogs;
  Config.maxChain = settings.maxChain;
  if (
    typeof settings.linkReachPercent === "number" &&
    settings.linkReachPercent >= 100 &&
    settings.linkReachPercent <= 400
  ) {
    Config.linkReach = settings.linkReachPercent / 100;
  }
  logInfo("board.linkReach", {
    reachPx: +(Config.tsumWidth * Config.linkReach).toFixed(0),
    reachTsumWidths: Config.linkReach,
  });
  gPages.attach(ts);
  gFever.reset();
  lorcanaReset();
  gForecastLast = "";
  if (
    typeof settings.pageHistoryDepth === "number" &&
    settings.pageHistoryDepth >= 0
  ) {
    gPages.historyDepth = settings.pageHistoryDepth;
  }
  if (typeof settings.deviceFps === "number" && settings.deviceFps > 0) {
    gPages.fps = settings.deviceFps;
  }
  gPages.keepShots = gPages.historyDepth > 0;
  gPages.shotDepth = ts.debug ? gPages.historyDepth : Config.reportTrailFrames;
  ts.noSkillLastFeverSec = settings.noSkillLastFeverSec;
  ts.claimAllWithoutCoins = settings.claimAllWithoutCoins;
  ts.tsumAppRestartFrequency = settings.tsumAppRestartFrequency;
  if (typeof TsumTaskController !== "function") {
    logError(
      "run.bundleIncomplete",
      "TsumTaskController is missing -- the bundle did not concatenate correctly",
    );
    return;
  }
  gTaskController = new TsumTaskController();
  const unlockFirst = settings.unlockLevelsFirst === true;
  const buyBoxesFirst = settings.buyBoxesFirst === true;
  const tsumListOnly = settings.tsumListOnly === true;
  gWalkthroughRun = settings.walkthrough === true;
  if (gWalkthroughRun) {
    if (unlockFirst) {
      logWarn("unlock.nowRefused", { reason: "walkthrough" });
    }
    if (buyBoxesFirst) {
      logWarn("box.nowRefused", { reason: "walkthrough" });
    }
    if (tsumListOnly) {
      logWarn("tsumList.nowRefused", { reason: "walkthrough" });
    }
  }
  const jobs = runTaskTable(settings);
  for (let i = 0; i < jobs.length; i++) {
    gTaskController.register(jobs[i], taskBody(ts, jobs[i].name));
  }
  if (gWalkthroughRun) {
    return;
  }
  if (unlockFirst) {
    queueUnlockSweep(ts, gTaskController);
  }
  if (buyBoxesFirst) {
    queueBuyBoxSweep(ts, gTaskController);
  }
  if (tsumListOnly) {
    queueTsumListExport(ts, gTaskController, true);
  }
}
function taskBody(run, name) {
  switch (name) {
    case "taskWalkthrough":
      return run.taskWalkthrough.bind(run);
    case "receiveOneItem":
      return run.taskReceiveOneItem.bind(run);
    case "receiveItems":
      return run.taskReceiveAllItems.bind(run);
    case "sendHearts":
      return run.taskSendHearts.bind(run);
    case "taskTsumAppRestart":
      return run.taskTsumAppRestart.bind(run);
    case "taskClickAssist":
      return run.taskClickAssist.bind(run);
    case "autoUnlockLevel":
      return () => {
        run.taskAutoUnlockLevel();
      };
    case "buyBoxes":
      return () => {
        run.taskBuyBoxes();
      };
    case "taskPlayGameQuick":
      return run.taskPlayGameQuick.bind(run);
  }
}
function endRun() {
  if (!gRunActive) {
    return;
  }
  gRunActive = false;
  gWalkthroughRun = false;
  gUnlockNowQueued = false;
  gBuyBoxNowQueued = false;
  gTsumListNowQueued = false;
  const rounds = ts === undefined ? 0 : ts.runCoins.rounds;
  if (ts !== undefined) {
    ts.isRunning = false;
  }
  if (gTaskController !== undefined) {
    gTaskController.stop();
    gTaskController = undefined;
  }
  gPages.detach();
  ts = undefined;
  emitScriptEvent("run.stopped", { rounds });
  logEndRun();
}
function requestStop() {
  gStopRequested = true;
  if (ts !== undefined) {
    logInfo("run.stop");
    ts.isRunning = false;
  }
  if (gTaskController !== undefined) {
    gTaskController.removeAllTasks();
    gTaskController.stop();
  }
}
function stop() {
  const run = ts;
  requestStop();
  if (!gRunActive) {
    return;
  }
  const deadline = Date.now() + StopWaitMs;
  while (gRunActive && Date.now() < deadline) {
    sleep(100);
  }
  if (gRunActive && run !== undefined) {
    logWarn("run.stopSlow", { waitedMs: StopWaitMs });
  }
}
function roundDelaySkip() {
  if (!gRunActive || ts === undefined) {
    return "no run";
  }
  const left = ts.roundDelayRemainingMs();
  if (left <= 0) {
    return "nothing waiting";
  }
  ts.nextRoundAt = 0;
  logInfo("play.roundDelaySkipped", { skippedMs: left });
  return "skipped " + Math.round(left / 1e3) + "s";
}
function applyLiveSettings(values) {
  if (!gRunActive || ts === undefined) {
    return "no run";
  }
  if (values === undefined) {
    return "no settings";
  }
  const wanted = values;
  const current = ts.settings;
  const keys = Object.keys(wanted);
  const applied = [];
  const held = [];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (wanted[key] === current[key]) {
      continue;
    }
    if (quickBarApplyOne(ts, key, wanted[key]) === undefined) {
      continue;
    }
    applied.push(key);
    if (quickBarHoldsBack(key)) {
      held.push(key);
    }
  }
  if (applied.length === 0) {
    return "nothing to apply";
  }
  logInfo(
    "settings.liveApplied",
    "The settings page changed the running world",
    { settings: applied, heldForNextRound: held },
  );
  quickBarSayHeldBack(ts, held.length);
  return (
    "applied " +
    applied.join(" ") +
    (held.length === 0 ? "" : " (" + held.join(" ") + " at the next round)")
  );
}
const UnlockNowTask = "autoUnlockLevelNow";
const UnlockNowRetryMs = 3 * 1e3;
let gUnlockNowQueued = false;
function queueUnlockSweep(run, controller) {
  gUnlockNowQueued = true;
  run.yieldAsked = true;
  let waited = false;
  controller.newTask(
    UnlockNowTask,
    function () {
      run.yieldAsked = false;
      if (!run.taskAutoUnlockLevel()) {
        run.yieldAsked = true;
        if (!waited) {
          waited = true;
          logInfo("unlock.nowWaiting");
        }
        return;
      }
      gUnlockNowQueued = false;
      controller.removeTask(UnlockNowTask);
    },
    UnlockNowRetryMs,
    0,
    false,
    10,
  );
  logInfo("unlock.nowQueued");
  run.banner("Raising level caps next", 4e3);
}
function unlockLevelsNow(settings) {
  if (!gRunActive || ts === undefined || gTaskController === undefined) {
    if (settings === undefined) {
      return "no run";
    }
    settings.unlockLevelsFirst = true;
    start(settings);
    return "started";
  }
  if (gWalkthroughRun) {
    logWarn("unlock.nowRefused", { reason: "walkthrough" });
    return "walkthrough recording";
  }
  if (gUnlockNowQueued) {
    return "already queued";
  }
  queueUnlockSweep(ts, gTaskController);
  return "queued";
}
const BuyBoxNowTask = "buyBoxesNow";
let gBuyBoxNowQueued = false;
function queueBuyBoxSweep(run, controller) {
  gBuyBoxNowQueued = true;
  run.yieldAsked = true;
  let waited = false;
  controller.newTask(
    BuyBoxNowTask,
    function () {
      run.yieldAsked = false;
      if (!run.taskBuyBoxes()) {
        run.yieldAsked = true;
        if (!waited) {
          waited = true;
          logInfo("box.nowWaiting");
        }
        return;
      }
      gBuyBoxNowQueued = false;
      controller.removeTask(BuyBoxNowTask);
    },
    UnlockNowRetryMs,
    0,
    false,
    11,
  );
  logInfo("box.nowQueued");
  run.banner("Buying boxes next", 4e3);
}
function buyBoxesNow(settings) {
  if (!gRunActive || ts === undefined || gTaskController === undefined) {
    if (settings === undefined) {
      return "no run";
    }
    settings.buyBoxesFirst = true;
    start(settings);
    return "started";
  }
  if (gWalkthroughRun) {
    logWarn("box.nowRefused", { reason: "walkthrough" });
    return "walkthrough recording";
  }
  if (gBuyBoxNowQueued) {
    return "already queued";
  }
  applyLiveSettings(settings);
  queueBuyBoxSweep(ts, gTaskController);
  return "queued";
}
const TsumListNowTask = "exportTsumListNow";
let gTsumListNowQueued = false;
function queueTsumListExport(run, controller, stopAfter) {
  gTsumListNowQueued = true;
  run.yieldAsked = true;
  let waited = false;
  controller.newTask(
    TsumListNowTask,
    function () {
      run.yieldAsked = false;
      if (!run.taskExportTsumList()) {
        run.yieldAsked = true;
        if (!waited) {
          waited = true;
          logInfo("tsumList.nowWaiting");
        }
        return;
      }
      gTsumListNowQueued = false;
      controller.removeTask(TsumListNowTask);
      if (stopAfter) {
        requestStop();
      }
    },
    UnlockNowRetryMs,
    0,
    false,
    12,
  );
  logInfo("tsumList.nowQueued");
  run.banner("Exporting the Tsum list next", 4e3);
}
function exportTsumListNow(settings) {
  if (!gRunActive || ts === undefined || gTaskController === undefined) {
    if (settings === undefined) {
      return "no run";
    }
    settings.tsumListOnly = true;
    start(settings);
    return "started";
  }
  if (gWalkthroughRun) {
    logWarn("tsumList.nowRefused", { reason: "walkthrough" });
    return "walkthrough recording";
  }
  if (gTsumListNowQueued) {
    return "already queued";
  }
  queueTsumListExport(ts, gTaskController, false);
  return "queued";
}
function rgb2hsv(rgb) {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const v = Math.max(r, g, b),
    c = v - Math.min(r, g, b);
  const h =
    c && (v === r ? (g - b) / c : v === g ? 2 + (b - r) / c : 4 + (r - g) / c);
  return {
    h: 60 * (h < 0 ? h + 6 : h),
    s: Math.round(v && (c / v) * 100),
    v: Math.round(v * 100),
  };
}
function quickBarRunning() {
  return gRunActive && ts !== undefined;
}
function quickBarState() {
  const state = { active: quickBarRunning() };
  if (ts !== undefined) {
    state["skillType"] = quickBarAsked(ts, "skillType", ts.skillType);
    state["lorcanaCard"] = quickBarAsked(ts, "lorcanaCard", ts.lorcanaCard);
    state["bonus5to4"] = quickBarAsked(ts, "bonus5to4", ts.bonus5to4);
    state["bonusScore"] = quickBarAsked(ts, "bonusScore", ts.scoreItem);
    state["bonusCoin"] = quickBarAsked(ts, "bonusCoin", ts.coinItem);
    state["bonusExp"] = quickBarAsked(ts, "bonusExp", ts.expItem);
    state["bonusTime"] = quickBarAsked(ts, "bonusTime", ts.timeItem);
    state["bonusBubble"] = quickBarAsked(ts, "bonusBubble", ts.bubbleItem);
    state["bonusCombo"] = quickBarAsked(ts, "bonusCombo", ts.comboItem);
    state["trackRoundStats"] = quickBarAsked(
      ts,
      "trackRoundStats",
      ts.trackRoundStats,
    );
    state["skillLevel"] = ts.skillLevel;
    state["maxChainsPerScan"] = ts.maxChainsPerScan;
    state["maxChain"] = Config.maxChain;
    state["skillWaitingTime"] = Math.round(ts.skillInterval / 1e3);
    state["skillSettleMs"] = ts.skillSettleMs;
    state["skillReactivationTenths"] = Math.round(ts.skillReactivationMs / 100);
    state["skillAutoTap"] = ts.skillAutoTap;
    state["noSkillLastFeverSec"] = ts.noSkillLastFeverSec;
    state["prioritizeMyTsum"] = ts.prioritizeMyTsum;
    state["useFan"] = ts.useFan;
    state["bubbleStrategy"] = ts.bubbleStrategy;
    state["holdBubblesLastFeverSec"] = ts.holdBubblesLastFeverSec;
    state["linkReachPercent"] = Math.round(Config.linkReach * 100);
    state["buyBoxType"] = ts.buyBoxType;
    state["buyBoxSize"] = ts.buyBoxSize;
    state["buyBoxMaxPurchases"] =
      ts.buyBoxMaxPurchases > 0 ? ts.buyBoxMaxPurchases : BuyBoxDefaultMax;
    state["autoUnlockMyTsumLevel"] = ts.autoUnlockMyTsumLevel;
    state["sendHeartsAuto"] = ts.sendHearts;
    state["receiveHeartsOneByOne"] = ts.receiveOneByOne;
    state["roundDelayMinutes"] = Math.round(ts.roundDelayMs / 6e4);
    state["maxRoundMinutes"] = Math.round(ts.maxRoundMs / 6e4);
    state["maxRoundAction"] = ts.maxRoundAction;
    state["stopAfterGames"] = ts.stopAfterGames;
    state["stopAfterAction"] = ts.stopAfterAction;
    state.roundDelayRemainingMs = ts.roundDelayRemainingMs();
    state.inRound = quickBarInRound(ts);
    state.nextRound = quickBarHeldKeys().join(" ");
    const coins = ts.runCoins;
    state.rounds = coins.rounds;
    state.baseCoinRounds = coins.baseRounds;
    state.finalCoinRounds = coins.finalRounds;
    state.baseCoinAvg =
      coins.baseRounds > 0
        ? Math.round(coins.baseTotal / coins.baseRounds)
        : -1;
    state.finalCoinAvg =
      coins.finalRounds > 0
        ? Math.round(coins.finalTotal / coins.finalRounds)
        : -1;
    const clock = ts.runClock;
    state.avgRoundSec =
      clock.rounds > 0 ? Math.round(clock.roundSec / clock.rounds) : -1;
    state.playedSec = clock.roundSec;
    state.runSec = Math.round((Date.now() - clock.startedAt) / 1e3);
  }
  return JSON.stringify(state);
}
function quickBarApply(key, value) {
  if (!quickBarRunning()) {
    return JSON.stringify({ ok: false, why: "no run" });
  }
  const applied = quickBarApplyOne(ts, key, value);
  if (applied === undefined) {
    logWarn(
      "quickBar.unknownSetting",
      "The Quick Bar named a setting it cannot change",
      { setting: key },
    );
    return JSON.stringify({ ok: false, why: "unknown setting" });
  }
  const held = quickBarHoldsBack(key);
  logInfo("quickBar.applied", "A setting was changed from the Quick Bar", {
    setting: key,
    value: applied,
    takesEffect: held ? "nextRound" : "now",
  });
  quickBarSayHeldBack(ts, held ? 1 : 0);
  return JSON.stringify({ ok: true, value: applied });
}
function quickBarApplyOne(tsum, key, value, atRoundStart) {
  if (atRoundStart !== true && quickBarHoldsBack(key)) {
    return quickBarSetAside(tsum, key, value);
  }
  let applied = value;
  switch (key) {
    case "skillType":
      tsum.skillType = value;
      tsum.setMyTsumPriority(true);
      break;
    case "skillLevel":
      applied = quickBarClamp(value, 1, 6);
      tsum.skillLevel = applied;
      break;
    case "maxChainsPerScan":
      applied = quickBarClamp(value, 1, 12);
      tsum.maxChainsPerScan = applied;
      break;
    case "maxChain":
      applied = quickBarClamp(value, 3, 15);
      Config.maxChain = applied;
      break;
    case "bonusScore":
      applied = !!value;
      tsum.scoreItem = applied;
      break;
    case "bonusCoin":
      applied = !!value;
      tsum.coinItem = applied;
      break;
    case "bonusExp":
      applied = !!value;
      tsum.expItem = applied;
      break;
    case "bonusTime":
      applied = !!value;
      tsum.timeItem = applied;
      break;
    case "bonusBubble":
      applied = !!value;
      tsum.bubbleItem = applied;
      break;
    case "bonusCombo":
      applied = !!value;
      tsum.comboItem = applied;
      break;
    case "lorcanaCard":
      applied = !!value;
      tsum.lorcanaCard = applied;
      break;
    case "prioritizeMyTsum":
      applied = !!value;
      tsum.prioritizeMyTsum = applied;
      break;
    case "useFan":
      applied = !!value;
      tsum.useFan = applied;
      break;
    case "skillAutoTap":
      applied = !!value;
      tsum.skillAutoTap = applied;
      break;
    case "bubbleStrategy":
      tsum.bubbleStrategy = value;
      break;
    case "sendHeartsAuto":
      applied = !!value;
      tsum.sendHearts = applied;
      quickBarSyncJob(tsum, "sendHearts", key, applied);
      break;
    case "receiveHeartsOneByOne":
      applied = !!value;
      tsum.receiveOneByOne = applied;
      quickBarSyncJob(tsum, "receiveOneItem", key, applied);
      break;
    case "holdBubblesLastFeverSec":
      applied = quickBarClamp(value, 0, 10);
      tsum.holdBubblesLastFeverSec = applied;
      break;
    case "skillWaitingTime":
      applied = quickBarClamp(value, 0, 15);
      tsum.skillInterval = applied * 1e3;
      break;
    case "skillSettleMs":
      applied = quickBarClamp(value, 0, 3e3);
      tsum.skillSettleMs = applied;
      break;
    case "skillReactivationTenths":
      applied = quickBarClamp(value, 0, 300);
      tsum.skillReactivationMs = applied * 100;
      break;
    case "noSkillLastFeverSec":
      applied = quickBarClamp(value, 0, 10);
      tsum.noSkillLastFeverSec = applied;
      break;
    case "linkReachPercent":
      applied = quickBarClamp(value, 100, 400);
      Config.linkReach = applied / 100;
      break;
    case "trackRoundStats":
      applied = !!value;
      if (
        applied &&
        !tsum.trackRoundStats &&
        typeof publishStats === "function"
      ) {
        publishStats(Config.recordDir + "/stats_*.csv");
      }
      tsum.trackRoundStats = applied;
      break;
    case "buyBoxType":
      tsum.buyBoxType = value;
      break;
    case "buyBoxSize":
      tsum.buyBoxSize = value;
      break;
    case "buyBoxMaxPurchases":
      applied = quickBarClamp(value, 1, BuyBoxMaxPurchases);
      tsum.buyBoxMaxPurchases = applied;
      break;
    case "autoUnlockMyTsumLevel":
      applied = !!value;
      tsum.autoUnlockMyTsumLevel = applied;
      break;
    case "roundDelayMinutes":
      applied = quickBarClamp(value, 0, 120);
      quickBarSetRoundDelay(tsum, applied * 60 * 1e3);
      break;
    case "maxRoundMinutes":
      applied = quickBarClamp(value, 0, 60);
      tsum.maxRoundMs = applied * 60 * 1e3;
      break;
    case "maxRoundAction":
      applied = value === "stop" ? "stop" : "coast";
      tsum.maxRoundAction = applied;
      break;
    case "stopAfterGames":
      applied = quickBarClamp(value, 0, 999);
      if (applied !== tsum.stopAfterGames) {
        tsum.gamesTowardStop = 0;
      }
      tsum.stopAfterGames = applied;
      break;
    case "stopAfterAction":
      applied = stopAfterActionOf(value);
      tsum.stopAfterAction = applied;
      break;
    case "bonus5to4":
      applied = !!value;
      tsum.bonus5to4 = applied;
      tsum.uniqueTsumCount = applied ? 4 : 5;
      break;
    default:
      return undefined;
  }
  quickBarRecord(tsum.settings, key, applied);
  return applied;
}
function quickBarRecord(settings, key, value) {
  settings[key] = value;
}
const LiveSettings = {
  ["maxChain"]: "now",
  ["maxChainsPerScan"]: "now",
  ["linkReachPercent"]: "now",
  ["prioritizeMyTsum"]: "now",
  ["useFan"]: "now",
  ["bubbleStrategy"]: "now",
  ["holdBubblesLastFeverSec"]: "now",
  ["skillWaitingTime"]: "now",
  ["skillSettleMs"]: "now",
  ["skillReactivationTenths"]: "now",
  ["skillAutoTap"]: "now",
  ["noSkillLastFeverSec"]: "now",
  ["skillLevel"]: "now",
  ["roundDelayMinutes"]: "now",
  ["maxRoundMinutes"]: "now",
  ["maxRoundAction"]: "now",
  ["stopAfterGames"]: "now",
  ["stopAfterAction"]: "now",
  ["buyBoxType"]: "now",
  ["buyBoxSize"]: "now",
  ["buyBoxMaxPurchases"]: "now",
  ["autoUnlockMyTsumLevel"]: "now",
  ["sendHeartsAuto"]: "now",
  ["receiveHeartsOneByOne"]: "now",
  ["skillType"]: "nextRound",
  ["lorcanaCard"]: "nextRound",
  ["bonus5to4"]: "nextRound",
  ["bonusScore"]: "nextRound",
  ["bonusCoin"]: "nextRound",
  ["bonusExp"]: "nextRound",
  ["bonusTime"]: "nextRound",
  ["bonusBubble"]: "nextRound",
  ["bonusCombo"]: "nextRound",
  ["trackRoundStats"]: "nextRound",
  ["autoPlayGame"]: "restart",
  ["clickAssist"]: "restart",
};
function quickBarInRound(tsum) {
  return tsum.openingRound || tsum.roundStartedAt !== 0;
}
function quickBarHeldKeys() {
  const keys = [];
  for (const key in LiveSettings) {
    if (LiveSettings[key] === "nextRound") {
      keys.push(key);
    }
  }
  return keys;
}
function quickBarHoldsBack(key) {
  const when = LiveSettings[key];
  return when !== undefined && when !== "now" && when !== "restart";
}
function quickBarSetAside(tsum, key, value) {
  const applied =
    typeof value === "boolean"
      ? value
      : typeof value === "number"
        ? Math.round(value)
        : String(value);
  tsum.pendingSettings[key] = applied;
  quickBarRecord(tsum.settings, key, applied);
  return applied;
}
function quickBarAsked(tsum, key, live) {
  const pending = tsum.pendingSettings[key];
  return pending === undefined ? live : pending;
}
function quickBarApplyPending(tsum) {
  const pending = tsum.pendingSettings;
  const keys = Object.keys(pending);
  if (keys.length === 0) {
    return;
  }
  tsum.pendingSettings = {};
  for (let i = 0; i < keys.length; i++) {
    quickBarApplyOne(tsum, keys[i], pending[keys[i]], true);
  }
  logInfo(
    "quickBar.pendingApplied",
    "Settings held back for the round now starting are on",
    { settings: keys.join(" ") },
  );
}
function quickBarSayHeldBack(tsum, held) {
  if (held <= 0) {
    return;
  }
  tsum.banner(
    held === 1
      ? "Applies at the next round"
      : held + " settings apply at the next round",
    3500,
  );
}
function quickBarSetRoundDelay(tsum, delayMs) {
  if (tsum.nextRoundAt !== 0) {
    const endsAt = tsum.nextRoundAt - tsum.roundDelayMs + delayMs;
    tsum.nextRoundAt = Math.max(endsAt, Date.now());
  }
  tsum.roundDelayMs = delayMs;
}
function quickBarSyncJob(tsum, name, key, on) {
  const controller = gTaskController;
  if (controller === undefined) {
    return;
  }
  if (!on) {
    controller.removeTask(name);
    return;
  }
  if (controller.tasks[name] !== undefined) {
    return;
  }
  const settings = {};
  for (const k in tsum.settings) {
    settings[k] = tsum.settings[k];
  }
  settings[key] = true;
  const jobs = runTaskTable(settings);
  for (let i = 0; i < jobs.length; i++) {
    if (jobs[i].name === name) {
      controller.register(jobs[i], taskBody(tsum, name));
    }
  }
}
function quickBarClamp(value, min, max) {
  const n = Math.round(Number(value));
  if (!isFinite(n)) {
    return min;
  }
  return n < min ? min : n > max ? max : n;
}
function onPause() {
  if (!quickBarRunning()) {
    return "no run";
  }
  const def = gPages.peek(1, 0);
  if (def === null) {
    return "nothing recognised on screen";
  }
  if (def.name === "GamePause") {
    return "the round is already paused";
  }
  if (def.name !== "GamePlaying") {
    return "not in a round (" + def.name + ")";
  }
  ts.tap(def.back);
  logInfo(
    "quickBar.pausedRound",
    "Paused the round so the Quick Bar can be used",
  );
  return "paused the round";
}
