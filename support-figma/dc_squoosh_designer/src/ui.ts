/**
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { Variant, SerializedNode } from "./timeline/types";
import { PlaybackController } from "./timeline/PlaybackController";
import { setGlobalActiveTransitions } from "./timeline/utils";
import { DataMapper } from "./services/DataMapper";
import { PropertiesPanel } from "./ui/PropertiesPanel";
import { ControlPanel, AnimationSettings } from "./ui/ControlPanel";
import { MotionIssuesPanel } from "./ui/MotionIssuesPanel";
import { MotionList } from "./ui/MotionList";
import { MotionTab } from "./ui/MotionTab";
import {
  findMatchingTransitionIndex,
  TransitionIndexResult,
  TransitionNavigationTarget,
  TransitionRuleSelector,
} from "./plugin/transition_index";
import {
  transitionSelectionHint,
  TransitionSelectionMessage,
} from "./plugin/transition_selection";
import {
  applyDeletedTransition,
  applySavedTransitionDraft,
  areCustomKeyframeMapsEqual,
  buildSpecFromSettings,
  cloneCustomKeyframesForTransition,
  extractSettingsFromTransition,
  normalizeVariantTransitions,
  resolvePreviewFromIndex,
} from "./plugin/transition_pair";
import { TabBar } from "./ui/TabBar";
import { TransitionsIndexDrawer } from "./ui/TransitionsIndexDrawer";
import { attachEasingPopover } from "./ui/EasingPopover";
import { TimelineManager } from "./ui/TimelineManager";
import { ResizeManager } from "./ui/ResizeManager";
import { SimpleTestRunner } from "./utils/SimpleTestRunner";
import { compareAndPrintChanges } from "./utils/debug_compare";
import { registerUITests } from "./ui/ui_tests";

interface PreservedDraft {
  componentName: string;
  toVariantName: string;
  transitionIndex: number;
  settings: AnimationSettings;
  customKeyframes: { [timelineId: string]: string };
  previewFromName: string;
}

interface PendingTransitionNavigation extends TransitionRuleSelector {
  variantName: string;
}

class AnimationUI {
  private timelineManager: TimelineManager;
  private playbackController: PlaybackController;
  private propertiesPanel: PropertiesPanel;
  private controlPanel: ControlPanel;
  private tabBar: TabBar;
  private motionTab: MotionTab;
  private transitionsIndexDrawer: TransitionsIndexDrawer;
  private resizeManager: ResizeManager;

  private timelineContainer: HTMLElement;
  private testRunner: SimpleTestRunner;

  private currentComponentName: string = "";
  private currentSerializedVariants: SerializedNode[] = [];
  private currentVariants: Variant[] = [];
  private currentFrameIndex: number = 0;
  private isAnimationReady: boolean = false;
  private playAfterReady: boolean = false;
  private previewPrepareWarnings: string[] = [];
  private previewError: string | null = null;
  private selectedTransitionsMap: { [variantName: string]: number } = {};

  /** Active in-memory draft state for the currently focused From -> To pair. */
  private activeTransitionIndex: number = 0;
  /** True when browsing an unconfigured From variant on a target that has no `*` rule. */
  private browsingNewOrigin: boolean = false;
  private draftSettings: AnimationSettings | null = null;
  private undoStack: Array<{
    settings: AnimationSettings;
    customKeyframes: Record<string, string>;
  }> = [];
  private redoStack: Array<{
    settings: AnimationSettings;
    customKeyframes: Record<string, string>;
  }> = [];
  private isApplyingUndoRedo = false;
  private savedCustomKeyframes: { [timelineId: string]: string } = {};
  private draftCustomKeyframes: { [timelineId: string]: string } = {};
  private preferredPreviewFromByTarget: { [toVariantName: string]: string } =
    {};
  /** Preserves an unsaved draft if the user temporarily deselects the component on the canvas. */
  private preservedDraft: PreservedDraft | null = null;
  /** Pair variants currently loaded into PlaybackController and TimelineEditor. */
  private activePairVariants: Variant[] = [];
  private activePairSerialized: SerializedNode[] = [];
  /** Queued rule to select when the next `update` arrives after jumping from the All rules drawer. */
  private pendingNavigationTarget: PendingTransitionNavigation | null = null;
  private lastTransitionSelectionValid: boolean = false;
  private isRunningTests = false;
  private lastUpdateMessage: Record<string, unknown> | null = null;

  constructor() {
    this.timelineContainer = document.getElementById("timeline-container")!;
    this.playbackController = new PlaybackController({
      animationData: null,
      serializedVariants: [],
      variants: [],
      pairMode: true,
    });

    // Initialize Components
    this.controlPanel = new ControlPanel(this.playbackController);
    // The tabs and everything on the Motion tab.
    this.tabBar = new TabBar();
    this.motionTab = new MotionTab({
      tabBar: this.tabBar,
      issuesPanel: new MotionIssuesPanel(),
      list: new MotionList(),
      controls: this.controlPanel,
      post: (message) => this.postToPlugin(message),
    });
    this.transitionsIndexDrawer = new TransitionsIndexDrawer();

    this.timelineManager = new TimelineManager(
      this.timelineContainer,
      this.playbackController,
      null,
    );

    this.propertiesPanel = new PropertiesPanel(
      this.timelineManager.editor,
      this.playbackController,
      (timelineId, serialized) =>
        this.handleDraftKeyframesChanged(timelineId, serialized),
    );

    const transitionEasing = document.getElementById(
      "easing",
    ) as HTMLSelectElement | null;
    const sectionEasing = document.getElementById(
      "section-easing",
    ) as HTMLSelectElement | null;
    attachEasingPopover(transitionEasing, {
      getDurationSec: () => {
        const input = document.getElementById(
          "duration",
        ) as HTMLInputElement | null;
        return input ? parseFloat(input.value) : NaN;
      },
    });
    attachEasingPopover(sectionEasing, {
      getDurationSec: () => {
        const el = document.getElementById("section-duration");
        return el?.textContent ? parseFloat(el.textContent) : NaN;
      },
      getInheritedEasing: () => transitionEasing?.value || "Linear",
    });
    this.timelineManager.setPropertiesPanel(this.propertiesPanel);

    this.resizeManager = new ResizeManager(
      document.getElementById("resizeHandle")!,
      document.getElementById("timeline-resizer")!,
      this.timelineContainer,
    );

    this.testRunner = new SimpleTestRunner("test-logs");
    registerUITests(
      this.testRunner,
      this.controlPanel,
      this.timelineManager,
      this.propertiesPanel,
    );

    this.setupEventListeners();
  }

  private setupEventListeners() {
    // Wiring ControlPanel events
    this.controlPanel.on("save", (settings: AnimationSettings) =>
      this.handleSave(settings),
    );
    this.controlPanel.on("discard", () => this.handleDiscard());
    this.controlPanel.on("undo", () => this.handleUndo());
    this.controlPanel.on("redo", () => this.handleRedo());
    this.controlPanel.on("delete-transition", (index: number) =>
      this.handleDeleteTransition(index),
    );
    this.controlPanel.on("transition-selected", (index: number) =>
      this.requestRuleSwitch(index),
    );
    this.controlPanel.on("new-transition", () => this.requestNewRule());
    this.controlPanel.on("from-variant-changed", (...args: unknown[]) =>
      this.handleFromVariantChanged(args[0] as string),
    );
    this.controlPanel.on("preview-from-changed", (...args: unknown[]) =>
      this.handlePreviewFromChanged(args[0] as string),
    );
    this.controlPanel.on("settings-draft-changed", (...args: unknown[]) =>
      this.handleSettingsDraftChanged(args[0] as AnimationSettings),
    );
    this.controlPanel.on("export", () => this.handleExport());
    this.controlPanel.on("import", (file: File) => this.requestImport(file));
    this.controlPanel.on("reset", () => this.requestReset());
    this.controlPanel.on("import-motion", (payload: unknown) => {
      const { mode, repeatType, direction } = payload as {
        mode: string;
        repeatType: string;
        direction: string;
      };
      this.postToPlugin({
        type: "import-motion",
        mode,
        repeatType,
        direction,
      });
    });
    this.controlPanel.on("clear-ambient-motion", () =>
      this.postToPlugin({ type: "clear-ambient-motion" }),
    );
    this.controlPanel.on("check-motion", () =>
      this.postToPlugin({ type: "check-motion" }),
    );
    this.controlPanel.on("clear-preview", () =>
      this.postToPlugin({ type: "clear-preview" }),
    );
    this.controlPanel.on("select-preview", (isSelecting: boolean) => {
      if (isSelecting) {
        this.postToPlugin({ type: "select-preview-frame" });
      } else {
        this.controlPanel.setSelectingPreview(true);
        this.postToPlugin({ type: "select-preview-frame" });
      }
    });

    this.controlPanel.on("frame-changed", (index: number) =>
      this.requestTargetVariantSwitch(index),
    );

    // All Transitions drawer and empty-state quick-jump
    this.transitionsIndexDrawer.on("scan", () => {
      parent.postMessage(
        { pluginMessage: { type: "scan-transitions-index" } },
        "*",
      );
    });
    this.transitionsIndexDrawer.on("navigate", (rawTarget: unknown) => {
      const target = rawTarget as TransitionNavigationTarget;
      this.transitionsIndexDrawer.close();
      this.guardUnsavedBefore(
        () => {},
        () => {
          this.preservedDraft = null;
          parent.postMessage(
            { pluginMessage: { type: "navigate-to-transition", ...target } },
            "*",
          );
        },
      );
    });
    this.tabBar.on("change", (tab: unknown) => {
      if (tab !== "transitions") {
        this.transitionsIndexDrawer.close();
      } else if (!this.lastTransitionSelectionValid) {
        this.transitionsIndexDrawer.requestScanIfNeeded();
      }
    });

    // Test Runner Events
    const runTestsButton = document.getElementById("run-tests-button");
    const closeTestsButton = document.getElementById("close-tests-button");
    const testContainer = document.getElementById("test-runner-container");

    if (runTestsButton && testContainer && closeTestsButton) {
      runTestsButton.onclick = () => {
        void this.runTestsSafely(testContainer);
      };
      closeTestsButton.onclick = () => {
        testContainer.style.display = "none";
      };
    }

    // Playback Controller Events
    this.playbackController.on("timeupdate", (time: number) => {
      const totalTime = this.playbackController.getTotalTime();
      if (totalTime > 0) {
        this.timelineManager.editor.setPlayheadPosition(time / totalTime);
        this.updateTimeDisplay(time, totalTime);
      }
      this.propertiesPanel.updateSectionPlayheadValue(time);
    });

    // Global Events
    window.addEventListener("mouseup", () => {
      document.body.classList.remove("no-select");
    });

    window.addEventListener("load", () =>
      parent.postMessage({ pluginMessage: { type: "ready" } }, "*"),
    );

    window.onmessage = (event: MessageEvent) => this.handleMessage(event);
  }

  private postToPlugin(message: Record<string, unknown>) {
    if (this.isRunningTests && message.type !== "run-sandbox-tests") return;
    parent.postMessage({ pluginMessage: message }, "*");
  }

  /**
   * Runs the UI + sandbox test suite without leaking outgoing plugin messages or leaving behind
   * mutated drafts, dirty indicators, undo history, or selection changes.
   */
  private async runTestsSafely(testContainer: HTMLElement) {
    if (this.isRunningTests) return;
    testContainer.style.display = "flex";
    const badge = document.getElementById("test-runner-badge");
    if (badge) {
      badge.hidden = false;
      badge.dataset.status = "running";
      badge.textContent = "Running\u2026";
    }

    this.playbackController.pause();
    const prevTime = this.playbackController.currentTime;
    const prevComponentName = this.currentComponentName;
    const prevFrameIndex = this.currentFrameIndex;
    const prevActiveTransitionIndex = this.activeTransitionIndex;
    const prevBrowsingNewOrigin = this.browsingNewOrigin;
    const prevDraftSettings = this.draftSettings
      ? { ...this.draftSettings }
      : null;
    const prevSavedCustomKeyframes = { ...this.savedCustomKeyframes };
    const prevDraftCustomKeyframes = { ...this.draftCustomKeyframes };
    const prevSelectedTransitionsMap = { ...this.selectedTransitionsMap };
    const prevPreferredPreviewFrom = { ...this.preferredPreviewFromByTarget };
    const prevPreservedDraft: PreservedDraft | null = this.preservedDraft
      ? JSON.parse(JSON.stringify(this.preservedDraft))
      : null;
    const prevUndoStack = this.undoStack.map((entry) => ({
      settings: { ...entry.settings },
      customKeyframes: { ...entry.customKeyframes },
    }));
    const prevRedoStack = this.redoStack.map((entry) => ({
      settings: { ...entry.settings },
      customKeyframes: { ...entry.customKeyframes },
    }));
    const prevHadUnsaved = this.controlPanel.hasUnsavedChanges();
    const prevEditor = this.timelineManager.editor;
    const prevSelectedTimelineId = prevEditor.getSelectedTimelineId();
    const prevSelectedKeyframeId = prevEditor.getSelectedKeyframeId();
    const prevSelectionRange = prevEditor.getSelectionRange();
    let prevSelectedKfPos: number | null = null;
    if (prevSelectedKeyframeId && prevEditor.getData()) {
      const found = this.playbackController.findKeyframeAndTimelineData(
        prevEditor.getData()!.nodes,
        prevSelectedKeyframeId,
      );
      if (found) prevSelectedKfPos = found.keyframe.position;
    }
    const prevEditorDisplay =
      document.getElementById("editor")?.style.display ?? "";
    const prevVariants: Variant[] = JSON.parse(
      JSON.stringify(this.currentVariants),
    );
    const prevSerialized: SerializedNode[] = JSON.parse(
      JSON.stringify(this.currentSerializedVariants),
    );
    const prevLastUpdate = this.lastUpdateMessage;

    this.isRunningTests = true;
    this.playbackController.setSuppressPreviewUpdates(true);
    try {
      const summary = await this.testRunner.run();
      if (badge) {
        badge.hidden = false;
        badge.dataset.status = summary.failed > 0 ? "fail" : "pass";
        badge.textContent =
          summary.failed > 0
            ? `${summary.passed} passed \u00b7 ${summary.failed} failed`
            : `${summary.passed} passed`;
      }
    } catch (err) {
      if (badge) {
        badge.hidden = false;
        badge.dataset.status = "fail";
        badge.textContent = "Error";
      }
      console.error("Test run failed:", err);
    } finally {
      this.currentComponentName = prevComponentName;
      this.currentVariants = prevVariants;
      this.currentSerializedVariants = prevSerialized;
      this.selectedTransitionsMap = prevSelectedTransitionsMap;
      this.preferredPreviewFromByTarget = prevPreferredPreviewFrom;
      this.preservedDraft = prevPreservedDraft;
      this.lastUpdateMessage = prevLastUpdate;
      setGlobalActiveTransitions(this.selectedTransitionsMap);

      const editorEl = document.getElementById("editor");
      if (prevVariants.length > 0) {
        this.currentFrameIndex = Math.max(
          0,
          Math.min(prevFrameIndex, prevVariants.length - 1),
        );
        this.controlPanel.updateKeyframeSelector(
          this.currentVariants,
          this.currentFrameIndex,
        );
        this.loadActiveRule(prevActiveTransitionIndex, {
          overrideSettings:
            prevHadUnsaved && prevDraftSettings ? prevDraftSettings : undefined,
          overrideCustomKeyframes: prevHadUnsaved
            ? prevDraftCustomKeyframes
            : undefined,
        });
        this.browsingNewOrigin = prevBrowsingNewOrigin;
        this.savedCustomKeyframes = prevSavedCustomKeyframes;
        this.draftCustomKeyframes = prevDraftCustomKeyframes;
        if (prevHadUnsaved) {
          this.controlPanel.setTimelineDirty(
            !areCustomKeyframeMapsEqual(
              this.draftCustomKeyframes,
              this.savedCustomKeyframes,
            ),
          );
          this.controlPanel.checkPropertiesChanged();
        } else {
          if (
            prevDraftSettings &&
            this.draftSettings &&
            prevDraftSettings.fromVariant !== this.draftSettings.fromVariant
          ) {
            this.controlPanel.setBrowsedOrigin(prevDraftSettings.fromVariant);
            this.draftSettings = { ...prevDraftSettings };
            this.rebuildPairTimeline(false);
          }
          this.controlPanel.setTimelineDirty(false);
          this.controlPanel.checkPropertiesChanged();
        }
        this.playbackController.seek(prevTime);
        const totalTime = this.playbackController.getTotalTime();
        this.updateTimeDisplay(prevTime, totalTime);

        if (prevSelectedTimelineId) {
          const nextData = prevEditor.getData();
          let restoredKf = false;
          if (nextData && prevSelectedKfPos !== null) {
            const findKf = (nodes: typeof nextData.nodes): boolean => {
              for (const n of nodes) {
                const tl = n.timelines.find(
                  (t) => t.id === prevSelectedTimelineId,
                );
                if (tl) {
                  const match = tl.keyframes.find(
                    (kf) => Math.abs(kf.position - prevSelectedKfPos!) < 0.001,
                  );
                  if (match) {
                    prevEditor.emit("keyframe:select_in_view", match.id);
                    this.propertiesPanel.updateKeyframeProperties(match);
                    return true;
                  }
                }
                if (n.children && findKf(n.children)) return true;
              }
              return false;
            };
            restoredKf = findKf(nextData.nodes);
          }
          if (!restoredKf) {
            const targetPos = prevSelectionRange
              ? (prevSelectionRange.start + prevSelectionRange.end) / 2
              : (prevSelectedKfPos ?? 0.0001);
            prevEditor.selectTimelineById(prevSelectedTimelineId, targetPos);
          }
        }
      } else {
        this.currentFrameIndex = 0;
        prevEditor.clearAllSelections();
        prevEditor.setData({ nodes: [], duration: 1 });
        this.propertiesPanel.resetKeyframePropertiesPanel();
        this.savedCustomKeyframes = prevSavedCustomKeyframes;
        this.draftCustomKeyframes = prevDraftCustomKeyframes;
        this.draftSettings = prevDraftSettings;
        if (prevDraftSettings) {
          this.controlPanel.updateInputs(prevDraftSettings);
        }
        this.controlPanel.setTimelineDirty(false);
        this.controlPanel.checkPropertiesChanged();
      }

      if (editorEl) {
        editorEl.style.display = prevEditorDisplay;
      }
      this.undoStack = prevUndoStack;
      this.redoStack = prevRedoStack;
      this.controlPanel.setUndoRedoState(
        this.undoStack.length > 1,
        this.redoStack.length > 0,
      );
      this.playbackController.setSuppressPreviewUpdates(false);
      this.isRunningTests = false;
    }
  }

  private updateTimeDisplay(time: number, totalTime: number) {
    const timeDisplay = document.getElementById("playhead-time-display");
    if (timeDisplay) {
      timeDisplay.innerHTML = `<span class="time-current">${time.toFixed(2)}s</span><span class="time-sep">/</span><span class="time-total">${totalTime.toFixed(2)}s</span>`;
    }
  }

  private currentTargetVariant(): Variant | undefined {
    return this.currentVariants[this.currentFrameIndex];
  }

  private activeRouteSummary(): string {
    const target = this.currentTargetVariant();
    const fromVal =
      this.draftSettings?.fromVariant ||
      this.controlPanel.getCurrentSettings().fromVariant ||
      "*";
    const nameVal =
      this.draftSettings?.animationName ||
      this.controlPanel.getCurrentSettings().animationName ||
      "Default";
    return `${fromVal} → ${target?.name || "?"} (${nameVal})`;
  }

  private guardUnsavedBefore(
    revertUI: () => void,
    proceed: () => void,
  ): boolean {
    if (!this.controlPanel.hasUnsavedChanges()) {
      proceed();
      return true;
    }
    revertUI();
    this.controlPanel.showUnsavedGuard(
      `Unsaved changes on ${this.activeRouteSummary()}. Save or discard before switching?`,
      () => {
        this.handleSave(this.controlPanel.getCurrentSettings());
        proceed();
      },
      () => {
        this.handleDiscard();
        proceed();
      },
    );
    return false;
  }

  /**
   * Loads the focused rule (`transitionIndex` on `currentVariants[currentFrameIndex]`) into
   * the draft state and re-projects the single-pair timeline.
   */
  private loadActiveRule(
    transitionIndex: number,
    options?: {
      preservePlayhead?: boolean;
      overrideSettings?: AnimationSettings;
      overrideCustomKeyframes?: { [timelineId: string]: string };
      overridePreviewFrom?: string;
    },
  ) {
    const targetVariant = this.currentTargetVariant();
    if (!targetVariant) return;

    const transitions = normalizeVariantTransitions(targetVariant);
    const isNew = transitionIndex < 0;
    const clampedIdx = isNew
      ? -1
      : Math.max(
          0,
          Math.min(transitionIndex, Math.max(0, transitions.length - 1)),
        );
    this.activeTransitionIndex = clampedIdx;
    this.browsingNewOrigin = false;
    if (!isNew) {
      this.selectedTransitionsMap[targetVariant.name] = clampedIdx;
      setGlobalActiveTransitions(this.selectedTransitionsMap);
    }

    const preferredPreview =
      options?.overridePreviewFrom ??
      this.preferredPreviewFromByTarget[targetVariant.name];

    this.controlPanel.setVariant(
      targetVariant,
      this.currentVariants,
      isNew ? "NEW" : clampedIdx,
      preferredPreview,
    );

    if (options?.overrideSettings) {
      this.controlPanel.updateInputs(options.overrideSettings);
      this.draftSettings = { ...options.overrideSettings };
    } else if (isNew) {
      this.draftSettings = this.controlPanel.getCurrentSettings();
    } else {
      this.draftSettings = extractSettingsFromTransition(
        transitions[clampedIdx],
        targetVariant.animation?.spec || targetVariant.animation?.default_spec,
      );
    }

    this.savedCustomKeyframes = isNew
      ? {}
      : cloneCustomKeyframesForTransition(targetVariant, clampedIdx);
    this.draftCustomKeyframes = options?.overrideCustomKeyframes
      ? { ...options.overrideCustomKeyframes }
      : { ...this.savedCustomKeyframes };

    const timelineDirty = !areCustomKeyframeMapsEqual(
      this.draftCustomKeyframes,
      this.savedCustomKeyframes,
    );
    this.controlPanel.setTimelineDirty(timelineDirty);
    this.resetHistory();

    this.timelineManager.editor.clearAllSelections();
    this.propertiesPanel.resetKeyframePropertiesPanel();
    this.rebuildPairTimeline(options?.preservePlayhead === true);
  }

  /**
   * Projects ONLY the active `[From -> To]` variant pair onto the timeline and live preview
   * using the current in-memory draft settings and draft custom keyframes.
   */
  private rebuildPairTimeline(preservePlayhead: boolean) {
    const targetVariant = this.currentTargetVariant();
    const toSerialized = this.currentSerializedVariants[this.currentFrameIndex];
    if (!targetVariant || !toSerialized) return;

    const settings =
      this.draftSettings || this.controlPanel.getCurrentSettings();
    const preferredPreview =
      this.controlPanel.getPreviewFromVariant() ||
      this.preferredPreviewFromByTarget[targetVariant.name];

    const fromIndex = resolvePreviewFromIndex(
      this.currentVariants,
      this.currentFrameIndex,
      settings.fromVariant,
      preferredPreview,
    );
    const fromVariant = this.currentVariants[fromIndex] || targetVariant;
    const fromSerialized =
      this.currentSerializedVariants[fromIndex] || toSerialized;

    if (
      settings.fromVariant === "*" &&
      fromVariant.name !== targetVariant.name
    ) {
      this.preferredPreviewFromByTarget[targetVariant.name] = fromVariant.name;
      this.controlPanel.setPreviewFromVariant(fromVariant.name);
    }

    const activeSpec = buildSpecFromSettings(settings);
    const prevRatio =
      preservePlayhead && this.playbackController.getTotalTime() > 0
        ? Math.max(
            0,
            Math.min(
              1,
              this.playbackController.currentTime /
                this.playbackController.getTotalTime(),
            ),
          )
        : 0;

    const { animationData, pairVariants, pairSerializedVariants, totalTime } =
      DataMapper.transformPairToAnimationData(
        fromVariant,
        targetVariant,
        fromSerialized,
        toSerialized,
        activeSpec,
        this.draftCustomKeyframes,
      );

    this.activePairVariants = pairVariants;
    this.activePairSerialized = pairSerializedVariants;
    this.propertiesPanel.setCurrentVariants(pairVariants);

    this.playbackController.updateData({
      animationData,
      serializedVariants: pairSerializedVariants,
      variants: pairVariants,
      pairMode: true,
    });
    this.timelineManager.editor.setData(animationData);

    const nextTime = preservePlayhead ? prevRatio * totalTime : 0;
    this.playbackController.seek(nextTime);
    this.updateTimeDisplay(nextTime, totalTime);
    this.updatePreviewDiagnosticsBanner();
  }

  private collectDuplicateLayerNames(variants: readonly SerializedNode[]): string[] {
    const duplicates = new Set<string>();
    for (const variant of variants) {
      const seen = new Set<string>();
      const walk = (node: SerializedNode, isRoot: boolean) => {
        if (!isRoot) {
          if (seen.has(node.name)) duplicates.add(node.name);
          else seen.add(node.name);
        }
        if (node.type === "INSTANCE" || node.type === "BOOLEAN_OPERATION") return;
        if (node.children) {
          for (const child of node.children) walk(child, false);
        }
      };
      walk(variant, true);
    }
    return Array.from(duplicates);
  }

  private updatePreviewDiagnosticsBanner() {
    const banner = document.getElementById("preview-diagnostics-banner");
    if (!banner) return;

    const parts: string[] = [];
    const details: string[] = [];
    let severity: "info" | "warning" | "error" = "info";
    const bump = (next: "info" | "warning" | "error") => {
      const rank = { info: 0, warning: 1, error: 2 };
      if (rank[next] > rank[severity]) severity = next;
    };

    if (this.previewError) {
      bump("error");
      parts.push(`Preview error: ${this.previewError}`);
      details.push(`Error: ${this.previewError}`);
    }

    if (this.currentVariants.length === 1) {
      bump("info");
      const msg =
        "Single-variant component set — add another variant to animate transitions.";
      parts.push(msg);
      details.push(msg);
    }

    if (this.activePairSerialized.length >= 2) {
      const duplicateNames = this.collectDuplicateLayerNames(
        this.activePairSerialized,
      );
      if (duplicateNames.length > 0) {
        bump("warning");
        parts.push(
          `${duplicateNames.length} duplicate layer name${duplicateNames.length === 1 ? "" : "s"} — rename uniquely for reliable animations`,
        );
        details.push(
          `Duplicate layer names (runtime matches animated layers by name): ${duplicateNames.slice(0, 8).join(", ")}${duplicateNames.length > 8 ? ` (+${duplicateNames.length - 8} more)` : ""}`,
        );
      }
    }

    for (const warning of this.previewPrepareWarnings) {
      bump("warning");
      parts.push(warning);
      details.push(`Warning: ${warning}`);
    }

    if (parts.length === 0) {
      banner.hidden = true;
      banner.textContent = "";
      banner.removeAttribute("title");
      return;
    }

    banner.hidden = false;
    banner.className = `preview-diagnostics-banner is-${severity}`;
    banner.textContent = parts.join(" · ");
    banner.title = details.join("\n");
  }

  private requestTargetVariantSwitch(index: number) {
    if (
      index === this.currentFrameIndex ||
      index < 0 ||
      index >= this.currentVariants.length
    ) {
      return;
    }
    this.guardUnsavedBefore(
      () => this.controlPanel.setSelectedFrame(this.currentFrameIndex),
      () => {
        this.playbackController.pause();
        this.currentFrameIndex = index;
        this.controlPanel.setSelectedFrame(index);
        const targetVariant = this.currentVariants[index];
        const savedIndex = targetVariant
          ? (this.selectedTransitionsMap[targetVariant.name] ?? 0)
          : 0;
        this.loadActiveRule(savedIndex);
      },
    );
  }

  private requestRuleSwitch(index: number) {
    if (index === this.activeTransitionIndex) return;
    this.guardUnsavedBefore(
      () =>
        this.controlPanel.syncSelectedTransitionUI(this.activeTransitionIndex),
      () => {
        this.playbackController.pause();
        this.loadActiveRule(index);
      },
    );
  }

  private requestNewRule() {
    const targetVariant = this.currentTargetVariant();
    if (!targetVariant) return;
    this.guardUnsavedBefore(
      () =>
        this.controlPanel.syncSelectedTransitionUI(this.activeTransitionIndex),
      () => {
        this.playbackController.pause();
        const transitions = normalizeVariantTransitions(targetVariant);
        // Prefer pre-selecting an unused concrete origin variant so creating a pair override is 1 click.
        const usedOrigins = new Set(transitions.map((t) => t.from));
        const candidateOrigin = this.currentVariants.find(
          (v) => v.name !== targetVariant.name && !usedOrigins.has(v.name),
        );
        const defaultFrom = candidateOrigin ? candidateOrigin.name : "*";
        const defaultName =
          defaultFrom !== "*" &&
          !transitions.some(
            (t) => t.from === defaultFrom && t.name === "Default",
          )
            ? "Default"
            : `Rule${transitions.length + 1}`;

        this.activeTransitionIndex = -1;
        this.browsingNewOrigin = false;
        this.savedCustomKeyframes = {};
        this.draftCustomKeyframes = {};
        this.controlPanel.startNewTransitionDraft(defaultFrom, defaultName);
        this.draftSettings = this.controlPanel.getCurrentSettings();
        this.controlPanel.setTimelineDirty(false);
        this.timelineManager.editor.clearAllSelections();
        this.propertiesPanel.resetKeyframePropertiesPanel();
        this.rebuildPairTimeline(false);
      },
    );
  }

  private handleFromVariantChanged(fromValue: string) {
    const targetVariant = this.currentTargetVariant();
    if (!targetVariant) return;

    // In "+ New Rule" draft mode, changing From directly updates the draft origin.
    if (this.activeTransitionIndex < 0) {
      this.draftSettings = this.controlPanel.getCurrentSettings();
      this.rebuildPairTimeline(true);
      return;
    }

    const prevFrom = this.draftSettings?.fromVariant ?? "*";
    if (this.controlPanel.hasUnsavedChanges()) {
      // Preserve unsaved edits and ask before switching away to another origin.
      this.controlPanel.updateInputs({
        ...this.controlPanel.getCurrentSettings(),
        fromVariant: prevFrom,
      });
      this.controlPanel.checkPropertiesChanged();
      this.guardUnsavedBefore(
        () => {},
        () => {
          this.playbackController.pause();
          this.applyCleanFromBrowse(fromValue);
        },
      );
      return;
    }

    this.applyCleanFromBrowse(fromValue);
  }

  private applyCleanFromBrowse(fromValue: string) {
    const targetVariant = this.currentTargetVariant();
    if (!targetVariant) return;

    const transitions = normalizeVariantTransitions(targetVariant);
    const currentRule = transitions[this.activeTransitionIndex];
    const exactNameIdx = currentRule
      ? transitions.findIndex(
          (t) => t.from === fromValue && t.name === currentRule.name,
        )
      : -1;
    const matchingIdx =
      exactNameIdx >= 0
        ? exactNameIdx
        : transitions.findIndex((t) => t.from === fromValue);

    if (matchingIdx >= 0) {
      this.loadActiveRule(matchingIdx);
      return;
    }

    // No dedicated rule exists for `fromValue`: browse cleanly using a wildcard (`*`) rule
    // (preserving the active `*` rule if already on one) without marking dirty. When no `*`
    // rule exists, mark `browsingNewOrigin` so Save creates a new rule instead of overwriting
    // an unrelated concrete rule.
    if (currentRule?.from === "*") {
      this.browsingNewOrigin = false;
    } else {
      const wildcardIdx = transitions.findIndex((t) => t.from === "*");
      if (wildcardIdx >= 0) {
        this.loadActiveRule(wildcardIdx);
      } else {
        this.browsingNewOrigin = true;
      }
    }
    this.controlPanel.setBrowsedOrigin(fromValue);
    this.draftSettings = this.controlPanel.getCurrentSettings();
    this.rebuildPairTimeline(false);
  }

  private handlePreviewFromChanged(previewFromName: string) {
    const targetVariant = this.currentTargetVariant();
    if (!targetVariant) return;
    this.preferredPreviewFromByTarget[targetVariant.name] = previewFromName;
    this.rebuildPairTimeline(true);
  }

  private snapshotDraft(): {
    settings: AnimationSettings;
    customKeyframes: Record<string, string>;
  } {
    const settings =
      this.draftSettings || this.controlPanel.getCurrentSettings();
    return {
      settings: { ...settings },
      customKeyframes: { ...this.draftCustomKeyframes },
    };
  }

  private resetHistory() {
    this.undoStack = [this.snapshotDraft()];
    this.redoStack = [];
    this.controlPanel.setUndoRedoState(false, false);
  }

  private recordHistorySnapshot() {
    if (this.isApplyingUndoRedo) return;
    const snap = this.snapshotDraft();
    const prev = this.undoStack[this.undoStack.length - 1];
    if (
      prev &&
      JSON.stringify(prev.settings) === JSON.stringify(snap.settings) &&
      areCustomKeyframeMapsEqual(prev.customKeyframes, snap.customKeyframes)
    ) {
      return;
    }
    this.undoStack.push(snap);
    if (this.undoStack.length > 50) {
      this.undoStack.shift();
    }
    this.redoStack = [];
    this.controlPanel.setUndoRedoState(this.undoStack.length > 1, false);
  }

  private rebuildPairTimelineRefreshingSelection(preservePlayhead: boolean) {
    const editor = this.timelineManager.editor;
    const prevData = editor.getData();
    const prevTimelineId = editor.getSelectedTimelineId();
    const prevRange = editor.getSelectionRange();
    const prevKfId = editor.getSelectedKeyframeId();
    let prevKfPos: number | null = null;
    if (prevKfId && prevData) {
      const found = this.playbackController.findKeyframeAndTimelineData(
        prevData.nodes,
        prevKfId,
      );
      if (found) prevKfPos = found.keyframe.position;
    }

    editor.clearAllSelections();
    this.propertiesPanel.resetKeyframePropertiesPanel();
    this.rebuildPairTimeline(preservePlayhead);

    if (!prevTimelineId) return;
    const nextData = editor.getData();
    if (!nextData) return;

    const findTimeline = (
      nodes: typeof nextData.nodes,
    ): (typeof nextData.nodes)[number]["timelines"][number] | null => {
      for (const n of nodes) {
        const t = n.timelines.find((tl) => tl.id === prevTimelineId);
        if (t) return t;
        const child = n.children ? findTimeline(n.children) : null;
        if (child) return child;
      }
      return null;
    };
    const nextTimeline = findTimeline(nextData.nodes);
    if (!nextTimeline) return;

    if (prevKfPos !== null) {
      const matchingKf = nextTimeline.keyframes.find(
        (kf) => Math.abs(kf.position - prevKfPos!) < 0.001,
      );
      if (matchingKf) {
        editor.emit("keyframe:select_in_view", matchingKf.id);
        this.propertiesPanel.updateKeyframeProperties(matchingKf);
        return;
      }
    }

    const targetPos = prevRange
      ? (prevRange.start + prevRange.end) / 2
      : prevKfPos ?? 0.0001;
    editor.selectTimelineById(prevTimelineId, targetPos);
  }

  private applyHistorySnapshot(snap: {
    settings: AnimationSettings;
    customKeyframes: Record<string, string>;
  }) {
    this.isApplyingUndoRedo = true;
    try {
      this.draftSettings = { ...snap.settings };
      this.draftCustomKeyframes = { ...snap.customKeyframes };
      this.controlPanel.updateInputs(this.draftSettings);
      const timelineDirty = !areCustomKeyframeMapsEqual(
        this.draftCustomKeyframes,
        this.savedCustomKeyframes,
      );
      this.controlPanel.setTimelineDirty(timelineDirty);
      this.rebuildPairTimelineRefreshingSelection(true);
    } finally {
      this.isApplyingUndoRedo = false;
      this.controlPanel.setUndoRedoState(
        this.undoStack.length > 1,
        this.redoStack.length > 0,
      );
    }
  }

  private handleUndo() {
    if (this.undoStack.length <= 1) return;
    const current = this.undoStack.pop()!;
    this.redoStack.push(current);
    this.applyHistorySnapshot(this.undoStack[this.undoStack.length - 1]);
  }

  private handleRedo() {
    if (this.redoStack.length === 0) return;
    const next = this.redoStack.pop()!;
    this.undoStack.push(next);
    this.applyHistorySnapshot(next);
  }

  private handleSettingsDraftChanged(settings: AnimationSettings) {
    this.draftSettings = { ...settings };
    this.recordHistorySnapshot();
    this.rebuildPairTimelineRefreshingSelection(true);
  }

  private handleDraftKeyframesChanged(
    timelineId: string,
    serialized: string | null,
  ) {
    if (serialized === null) {
      delete this.draftCustomKeyframes[timelineId];
    } else {
      this.draftCustomKeyframes[timelineId] = serialized;
    }
    this.recordHistorySnapshot();
    const timelineDirty = !areCustomKeyframeMapsEqual(
      this.draftCustomKeyframes,
      this.savedCustomKeyframes,
    );
    this.controlPanel.setTimelineDirty(timelineDirty);
  }

  private handleSave(settings: AnimationSettings) {
    const targetVariant = this.currentTargetVariant();
    if (!targetVariant) return;

    const saveIndex = this.browsingNewOrigin ? -1 : this.activeTransitionIndex;
    const { animation, savedIndex } = applySavedTransitionDraft(
      targetVariant,
      saveIndex,
      settings,
      this.draftCustomKeyframes,
    );
    targetVariant.animation = animation;
    this.browsingNewOrigin = false;
    this.preservedDraft = null;

    this.postToPlugin({
      type: "save-data",
      frameName: targetVariant.name,
      data: JSON.stringify(animation),
    });

    this.selectedTransitionsMap[targetVariant.name] = savedIndex;
    setGlobalActiveTransitions(this.selectedTransitionsMap);
    this.loadActiveRule(savedIndex, { preservePlayhead: true });
  }

  private handleDiscard() {
    this.preservedDraft = null;
    const targetVariant = this.currentTargetVariant();
    if (!targetVariant) return;

    const savedIndex =
      this.activeTransitionIndex >= 0
        ? this.activeTransitionIndex
        : (this.selectedTransitionsMap[targetVariant.name] ?? 0);
    this.loadActiveRule(savedIndex, { preservePlayhead: false });
  }

  private handleDeleteTransition(index: number) {
    const targetVariant = this.currentTargetVariant();
    if (!targetVariant) return;

    const { animation, nextIndex } = applyDeletedTransition(
      targetVariant,
      index,
    );
    targetVariant.animation = animation;
    this.preservedDraft = null;

    this.postToPlugin({
      type: "save-data",
      frameName: targetVariant.name,
      data: JSON.stringify(animation),
    });

    this.selectedTransitionsMap[targetVariant.name] = nextIndex;
    setGlobalActiveTransitions(this.selectedTransitionsMap);
    this.loadActiveRule(nextIndex, { preservePlayhead: false });
  }

  private handleExport() {
    const dataToExport = {
      variants: this.currentVariants,
      serializedVariants: this.currentSerializedVariants,
      animationData: DataMapper.transformDataToAnimationData(
        this.currentVariants,
        this.currentSerializedVariants,
        this.selectedTransitionsMap,
      ),
    };
    const dataStr =
      "data:text/json;charset=utf-8," +
      encodeURIComponent(JSON.stringify(dataToExport, null, 2));
    const downloadAnchorNode = document.createElement("a");
    downloadAnchorNode.setAttribute("href", dataStr);
    downloadAnchorNode.setAttribute("download", "animation_data.json");
    document.body.appendChild(downloadAnchorNode);
    downloadAnchorNode.click();
    downloadAnchorNode.remove();
  }

  private requestImport(file: File) {
    this.guardUnsavedBefore(
      () => {},
      () => this.handleImport(file),
    );
  }

  private requestReset() {
    this.guardUnsavedBefore(
      () => {},
      () => {
        this.preservedDraft = null;
        this.postToPlugin({ type: "reset-data" });
      },
    );
  }

  private handleImport(file: File) {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const content = e.target?.result as string;
        if (!content) return;
        const imported = JSON.parse(content);
        if (!imported.variants || !Array.isArray(imported.variants)) {
          alert("Invalid animation_data.json file: missing variants array.");
          return;
        }

        imported.variants.forEach((importedVariant: Variant) => {
          const targetVariant = this.currentVariants.find(
            (v) => v.name === importedVariant.name,
          );
          if (targetVariant && importedVariant.animation) {
            targetVariant.animation = importedVariant.animation;

            this.postToPlugin({
              type: "save-data",
              frameName: targetVariant.name,
              data: JSON.stringify(importedVariant.animation),
              silent: true,
            });
          }
        });

        this.preservedDraft = null;
        this.controlPanel.updateKeyframeSelector(
          this.currentVariants,
          this.currentFrameIndex,
        );
        const targetVariant = this.currentTargetVariant();
        const savedIndex = targetVariant
          ? (this.selectedTransitionsMap[targetVariant.name] ?? 0)
          : 0;
        this.loadActiveRule(savedIndex, { preservePlayhead: false });
        alert("Successfully imported and saved animation data to Figma!");
      } catch (err) {
        console.error("Error importing file:", err);
        alert("Failed to parse imported JSON file.");
      }
    };
    reader.readAsText(file);
  }

  private stashDraftIfDirty() {
    const targetVariant = this.currentTargetVariant();
    if (
      !targetVariant ||
      !this.currentComponentName ||
      !this.controlPanel.hasUnsavedChanges()
    ) {
      return;
    }
    this.preservedDraft = {
      componentName: this.currentComponentName,
      toVariantName: targetVariant.name,
      transitionIndex: this.activeTransitionIndex,
      settings: this.controlPanel.getCurrentSettings(),
      customKeyframes: { ...this.draftCustomKeyframes },
      previewFromName: this.controlPanel.getPreviewFromVariant(),
    };
  }

  private handleMessage(event: MessageEvent) {
    const pluginMessage = event.data.pluginMessage;
    if (!pluginMessage) return;
    // The tabs and everything about Figma Motion.
    if (this.motionTab.handleMessage(pluginMessage)) return;

    switch (pluginMessage.type) {
      case "animation-ready": {
        this.isAnimationReady = true;
        this.previewError = null;
        this.previewPrepareWarnings = Array.isArray(pluginMessage.warnings)
          ? pluginMessage.warnings.filter(
              (w: unknown): w is string => typeof w === "string" && w.length > 0,
            )
          : [];
        this.playbackController.setSuppressPreviewUpdates(this.isRunningTests);
        this.updatePreviewDiagnosticsBanner();
        this.playbackController.seek(this.playbackController.currentTime);
        if (this.playAfterReady) {
          this.playAfterReady = false;
          this.playbackController.play();
        }
        break;
      }
      case "preview-error": {
        this.isAnimationReady = false;
        this.playAfterReady = false;
        this.previewError =
          typeof pluginMessage.message === "string" &&
          pluginMessage.message.trim().length > 0
            ? pluginMessage.message
            : "Could not prepare preview frame for this component.";
        this.playbackController.setSuppressPreviewUpdates(this.isRunningTests);
        this.updatePreviewDiagnosticsBanner();
        break;
      }
      case "selection-mode-started": {
        this.controlPanel.setSelectingPreview(true);
        break;
      }
      case "selection-mode-ended": {
        this.controlPanel.setSelectingPreview(false);
        break;
      }
      case "preview-frame-selected": {
        this.controlPanel.setSelectingPreview(false, pluginMessage.name);
        break;
      }
      case "preview-frame-cleared": {
        this.controlPanel.setSelectingPreview(false);
        break;
      }
      case "clear-timeline": {
        this.stashDraftIfDirty();
        this.playbackController.pause();
        this.isAnimationReady = false;
        this.previewError = null;
        this.previewPrepareWarnings = [];
        this.playbackController.setSuppressPreviewUpdates(this.isRunningTests);
        this.currentSerializedVariants = [];
        this.currentVariants = [];
        this.activePairVariants = [];
        this.activePairSerialized = [];
        this.currentFrameIndex = 0;
        // Do not destroy/recreate the editor, just clear its data to preserve references
        this.timelineManager.editor.setData({ nodes: [], duration: 1 });
        this.propertiesPanel.resetKeyframePropertiesPanel();
        this.updateTimeDisplay(0, 0);
        this.updatePreviewDiagnosticsBanner();
        break;
      }
      case "clear": {
        this.stashDraftIfDirty();
        this.playbackController.pause();
        this.isAnimationReady = false;
        this.previewError = null;
        this.previewPrepareWarnings = [];
        this.playbackController.setSuppressPreviewUpdates(this.isRunningTests);
        document.getElementById("editor")!.style.display = "none";
        this.currentSerializedVariants = [];
        this.currentVariants = [];
        this.activePairVariants = [];
        this.activePairSerialized = [];
        this.currentFrameIndex = 0;
        this.updatePreviewDiagnosticsBanner();
        break;
      }
      case "transitions-index-loading": {
        this.transitionsIndexDrawer.setLoading(true);
        break;
      }
      case "transitions-index-result": {
        this.transitionsIndexDrawer.setResult(
          pluginMessage.result as TransitionIndexResult,
        );
        break;
      }
      case "transitions-index-error": {
        this.transitionsIndexDrawer.setError(
          typeof pluginMessage.message === "string"
            ? pluginMessage.message
            : "Could not scan transitions in this document.",
        );
        break;
      }
      case "transitions-index-stale": {
        this.transitionsIndexDrawer.markStale();
        break;
      }
      case "select-transition-rule": {
        this.pendingNavigationTarget = {
          variantName:
            typeof pluginMessage.variantName === "string"
              ? pluginMessage.variantName
              : "",
          from:
            typeof pluginMessage.from === "string"
              ? pluginMessage.from
              : undefined,
          to:
            typeof pluginMessage.to === "string" ? pluginMessage.to : undefined,
          ruleName:
            typeof pluginMessage.ruleName === "string"
              ? pluginMessage.ruleName
              : undefined,
          ruleIndex:
            typeof pluginMessage.ruleIndex === "number"
              ? pluginMessage.ruleIndex
              : undefined,
        };
        break;
      }
      case "update": {
        if (this.isRunningTests) break;
        try {
          this.lastUpdateMessage = JSON.parse(JSON.stringify(pluginMessage));
        } catch {
          this.lastUpdateMessage = { ...pluginMessage };
        }
        this.stashDraftIfDirty();
        this.isAnimationReady = false;
        this.previewError = null;
        this.previewPrepareWarnings = [];
        this.playbackController.pause();
        this.playbackController.setSuppressPreviewUpdates(true);
        document.getElementById("editor")!.style.display = "block";
        const {
          componentName,
          variants,
          serializedVariants,
          selectedVariantName,
        } = pluginMessage;
        this.currentComponentName = componentName || "";
        this.currentSerializedVariants = serializedVariants;
        this.currentVariants = variants;

        const pendingNav = this.pendingNavigationTarget;
        this.pendingNavigationTarget = null;

        let startIndex = 0;
        if (pendingNav && pendingNav.variantName) {
          const navIdx = variants.findIndex(
            (v: Variant) => v.name === pendingNav.variantName,
          );
          if (navIdx !== -1) startIndex = navIdx;
        } else if (selectedVariantName) {
          const index = variants.findIndex(
            (v: Variant) => v.name === selectedVariantName,
          );
          if (index !== -1) startIndex = index;
        }

        // Restore a preserved unsaved draft when returning to the same component & target variant.
        const matchingDraft =
          !pendingNav &&
          this.preservedDraft &&
          this.preservedDraft.componentName === this.currentComponentName
            ? this.preservedDraft
            : null;
        if (matchingDraft) {
          const draftToIdx = variants.findIndex(
            (v: Variant) => v.name === matchingDraft.toVariantName,
          );
          if (
            draftToIdx !== -1 &&
            (!selectedVariantName || draftToIdx === startIndex)
          ) {
            startIndex = draftToIdx;
          }
        }

        this.currentFrameIndex = startIndex;
        this.controlPanel.updateKeyframeSelector(variants, startIndex);

        const targetVariant = variants[startIndex];
        try {
          if (
            matchingDraft &&
            targetVariant &&
            targetVariant.name === matchingDraft.toVariantName
          ) {
            this.preservedDraft = null;
            this.loadActiveRule(matchingDraft.transitionIndex, {
              overrideSettings: matchingDraft.settings,
              overrideCustomKeyframes: matchingDraft.customKeyframes,
              overridePreviewFrom: matchingDraft.previewFromName,
            });
            this.controlPanel.checkPropertiesChanged();
          } else {
            if (
              this.preservedDraft &&
              this.preservedDraft.componentName !== this.currentComponentName
            ) {
              this.preservedDraft = null;
            }
            let ruleIndex = targetVariant
              ? (this.selectedTransitionsMap[targetVariant.name] ?? 0)
              : 0;
            if (pendingNav && targetVariant) {
              const transitions = normalizeVariantTransitions(targetVariant);
              ruleIndex = findMatchingTransitionIndex(transitions, pendingNav);
              this.selectedTransitionsMap[targetVariant.name] = ruleIndex;
              setGlobalActiveTransitions(this.selectedTransitionsMap);
            }
            this.loadActiveRule(ruleIndex);
          }
        } catch (err) {
          console.error("Failed to build transition timeline:", err);
          this.previewError =
            err instanceof Error
              ? `Timeline error: ${err.message}`
              : "Failed to build transition timeline for this component.";
          this.timelineManager.editor.setData({ nodes: [], duration: 1 });
          this.updatePreviewDiagnosticsBanner();
        }

        this.postToPlugin({ type: "prepare-animation" });
        break;
      }
      case "preview-node-changed": {
        const { originalNodeId, nodeProps } = pluginMessage;
        compareAndPrintChanges(
          originalNodeId,
          nodeProps,
          this.currentSerializedVariants,
          this.currentFrameIndex,
          this.timelineManager,
          this.playbackController,
        );
        break;
      }
      case "preview-node-selected": {
        break;
      }
      case "preview-update-complete": {
        this.playbackController.acknowledgePreviewUpdate();
        break;
      }
      case "transition-selection": {
        // Whether there is one component or variant selected to edit.
        const state = pluginMessage as TransitionSelectionMessage;
        const parsedState = {
          valid: state.valid === true,
          count: typeof state.count === "number" ? state.count : 0,
          reason: state.reason,
          name: typeof state.name === "string" ? state.name : undefined,
        };
        this.lastTransitionSelectionValid = parsedState.valid;
        let customHint: string | undefined;
        if (!parsedState.valid) {
          this.stashDraftIfDirty();
          if (this.preservedDraft) {
            const baseHint = transitionSelectionHint(parsedState);
            customHint = `${baseHint} Unsaved draft for "${this.preservedDraft.componentName}" is kept until you re-select it.`;
          }
          if (this.tabBar.getActive() === "transitions") {
            this.transitionsIndexDrawer.requestScanIfNeeded();
          }
        }
        this.controlPanel.setTransitionSelection(parsedState, customHint);
        break;
      }
    }
  }
}

new AnimationUI();
