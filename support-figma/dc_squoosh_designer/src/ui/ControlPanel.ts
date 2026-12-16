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

import { EventEmitter } from "../timeline/EventEmitter";
import { PlaybackController } from "../timeline/PlaybackController";
import { Variant, TransitionSpec } from "../timeline/types";
import { ENTRY_MODE_UI_ENABLED } from "../plugin/motion_config";
import {
  transitionSelectionHint,
  TransitionSelectionState,
} from "../plugin/transition_selection";
import {
  areSettingsEqual,
  DEFAULT_TRANSITION_SETTINGS,
  extractSettingsFromTransition,
  formatTransitionRuleLabel,
  normalizeVariantTransitions,
  resolvePreviewFromIndex,
  TransitionRuleSettings,
} from "../plugin/transition_pair";
import { getEasingCurvePath } from "./properties/PropertyElementBuilder";

/**
 * Settings for the animation configuration.
 */
export type AnimationSettings = TransitionRuleSettings;

/**
 * Manages the main control panel UI, including playback controls, focused From -> To route bar,
 * unified manual Save/Discard controls, settings inputs, and overflow action menu.
 */
export class ControlPanel extends EventEmitter {
  private playbackController: PlaybackController;

  private playButton: HTMLButtonElement;
  private undoButton: HTMLButtonElement | null;
  private redoButton: HTMLButtonElement | null;
  private saveButton: HTMLButtonElement;
  private discardButton: HTMLButtonElement;
  private pingButton: HTMLButtonElement;
  private clearPreviewButton: HTMLButtonElement;
  private exportButton: HTMLButtonElement;
  private importButton: HTMLButtonElement;
  private importFileInput: HTMLInputElement;
  private resetButton: HTMLButtonElement;
  private selectPreviewFrameButton: HTMLButtonElement;
  private importMotionButton: HTMLButtonElement | null;
  private motionModeSelect: HTMLSelectElement | null;
  private motionRepeatSelect: HTMLSelectElement | null;
  private motionDirectionSelect: HTMLSelectElement | null;
  private clearAmbientButton: HTMLButtonElement | null;
  private checkMotionButton: HTMLButtonElement | null;
  private motionStatusDisplay: HTMLElement | null;
  private keyframeSelect: HTMLSelectElement;
  private fromVariantSelect: HTMLSelectElement;
  private animationNameInput: HTMLInputElement;
  private initialDelayInput: HTMLInputElement;
  private durationInput: HTMLInputElement;
  private easingSelect: HTMLSelectElement;
  private interruptTypeSelect: HTMLSelectElement;
  private continueCheckbox: HTMLInputElement;
  private throttleUpdatesCheckbox: HTMLInputElement;
  private transitionSelect?: HTMLSelectElement;
  private deleteTransitionButton?: HTMLButtonElement;
  private newRuleButton: HTMLButtonElement | null;
  private moreActionsButton: HTMLButtonElement | null;
  private moreActionsMenu: HTMLElement | null;
  private motionMoreButton: HTMLButtonElement | null;
  private motionMoreMenu: HTMLElement | null;
  private easingCurveIcon: SVGElement | null;
  private unsavedIndicator: HTMLElement | null;
  private wildcardPreviewRow: HTMLElement | null;
  private previewFromSelect: HTMLSelectElement | null;
  private transitionRouteBadge: HTMLElement | null;
  private unsavedGuard: HTMLElement | null;
  private unsavedGuardText: HTMLElement | null;
  private guardSaveButton: HTMLButtonElement | null;
  private guardDiscardButton: HTMLButtonElement | null;
  private guardCancelButton: HTMLButtonElement | null;

  private currentTransitions: TransitionSpec[] = [];
  private allVariants: Variant[] = [];
  private currentVariantName: string = "";
  private selectedTransitionIndex: number = 0;
  private transitionHint: HTMLElement | null;
  private listeners = new AbortController();
  /** True while one component or variant is selected, so that there is something to edit. */
  private transitionsAvailable = true;
  /** True when Delay or Duration input contains an empty, negative, or non-numeric value. */
  private hasInvalidSettings = false;
  /** True when custom keyframes, section easings, or custom timelines differ from saved data. */
  private timelineDirty = false;
  /** True when either form settings, new-rule state, or timeline edits are unsaved. */
  private dirty = false;
  /**
   * Concrete origin being browsed while inheriting an existing rule (e.g. `*`),
   * so switching `From` to inspect a pair never marks the rule dirty until edited.
   */
  private browsedOrigin: string | null = null;

  private guardCallbacks: {
    onSave: () => void;
    onDiscard: () => void;
    onCancel?: () => void;
  } | null = null;

  private initialSettings: AnimationSettings = {
    ...DEFAULT_TRANSITION_SETTINGS,
  };

  constructor(playbackController: PlaybackController) {
    super();
    this.playbackController = playbackController;

    this.playButton = document.getElementById(
      "play-button",
    ) as HTMLButtonElement;
    this.undoButton = document.getElementById(
      "undo-button",
    ) as HTMLButtonElement | null;
    this.redoButton = document.getElementById(
      "redo-button",
    ) as HTMLButtonElement | null;
    this.saveButton = document.getElementById(
      "save-button",
    ) as HTMLButtonElement;
    this.discardButton = document.getElementById(
      "discard-button",
    ) as HTMLButtonElement;
    this.pingButton = document.getElementById(
      "ping-button",
    ) as HTMLButtonElement;
    this.clearPreviewButton = document.getElementById(
      "clear-preview-button",
    ) as HTMLButtonElement;
    this.exportButton = document.getElementById(
      "export-button",
    ) as HTMLButtonElement;
    this.importButton = document.getElementById(
      "import-button",
    ) as HTMLButtonElement;
    this.importFileInput = document.getElementById(
      "import-file-input",
    ) as HTMLInputElement;
    this.resetButton = document.getElementById(
      "reset-button",
    ) as HTMLButtonElement;
    this.selectPreviewFrameButton = document.getElementById(
      "select-preview-frame-button",
    ) as HTMLButtonElement;
    this.importMotionButton = document.getElementById(
      "import-motion-button",
    ) as HTMLButtonElement | null;
    this.motionModeSelect = document.getElementById(
      "motion-mode-select",
    ) as HTMLSelectElement | null;
    this.motionRepeatSelect = document.getElementById(
      "motion-repeat-select",
    ) as HTMLSelectElement | null;
    this.motionDirectionSelect = document.getElementById(
      "motion-direction-select",
    ) as HTMLSelectElement | null;
    this.clearAmbientButton = document.getElementById(
      "clear-ambient-button",
    ) as HTMLButtonElement | null;
    this.checkMotionButton = document.getElementById(
      "check-motion-button",
    ) as HTMLButtonElement | null;
    this.motionStatusDisplay = document.getElementById("motion-status");
    this.keyframeSelect = document.getElementById(
      "keyframe-select",
    ) as HTMLSelectElement;
    this.fromVariantSelect = document.getElementById(
      "from-variant",
    ) as HTMLSelectElement;
    this.animationNameInput = document.getElementById(
      "animation-name",
    ) as HTMLInputElement;
    this.initialDelayInput = document.getElementById(
      "initial-delay",
    ) as HTMLInputElement;
    this.durationInput = document.getElementById(
      "duration",
    ) as HTMLInputElement;
    this.easingSelect = document.getElementById("easing") as HTMLSelectElement;
    this.interruptTypeSelect = document.getElementById(
      "interrupt-type",
    ) as HTMLSelectElement;
    this.continueCheckbox = document.getElementById(
      "continue-checkbox",
    ) as HTMLInputElement;
    this.throttleUpdatesCheckbox = document.getElementById(
      "throttle-updates-checkbox",
    ) as HTMLInputElement;
    this.transitionSelect =
      (document.getElementById("transition-select") as HTMLSelectElement) ||
      undefined;
    this.deleteTransitionButton =
      (document.getElementById(
        "delete-transition-button",
      ) as HTMLButtonElement) || undefined;
    this.newRuleButton = document.getElementById(
      "new-rule-button",
    ) as HTMLButtonElement | null;
    this.moreActionsButton = document.getElementById(
      "more-actions-button",
    ) as HTMLButtonElement | null;
    this.moreActionsMenu = document.getElementById("more-actions-menu");
    this.motionMoreButton = document.getElementById(
      "motion-more-button",
    ) as HTMLButtonElement | null;
    this.motionMoreMenu = document.getElementById("motion-more-menu");
    this.easingCurveIcon = document.getElementById(
      "easing-curve-icon",
    ) as SVGElement | null;
    this.unsavedIndicator = document.getElementById("unsaved-indicator");
    this.wildcardPreviewRow = document.getElementById("wildcard-preview-row");
    this.previewFromSelect = document.getElementById(
      "preview-from-variant",
    ) as HTMLSelectElement | null;
    this.transitionRouteBadge = document.getElementById(
      "transition-route-badge",
    );
    this.unsavedGuard = document.getElementById("unsaved-guard");
    this.unsavedGuardText = document.getElementById("unsaved-guard-text");
    this.guardSaveButton = document.getElementById(
      "guard-save-button",
    ) as HTMLButtonElement | null;
    this.guardDiscardButton = document.getElementById(
      "guard-discard-button",
    ) as HTMLButtonElement | null;
    this.guardCancelButton = document.getElementById(
      "guard-cancel-button",
    ) as HTMLButtonElement | null;

    this.transitionHint = document.getElementById("transition-hint");

    this.setupEventListeners();
    this.setupOverflowMenu();
    this.setupGuardButtons();
    this.setupPlaybackListeners();

    // Initialize controller state
    this.playbackController.setContinue(this.continueCheckbox.checked);
    this.playbackController.setThrottleUpdates(
      this.throttleUpdatesCheckbox.checked,
    );
    this.syncTogglePill(this.continueCheckbox);
    this.syncTogglePill(this.throttleUpdatesCheckbox);
    this.updateEasingCurveIcon();
  }

  private updateEasingCurveIcon() {
    if (!this.easingCurveIcon) return;
    const path = this.easingCurveIcon.querySelector("path");
    if (path) {
      path.setAttribute("d", getEasingCurvePath(this.easingSelect.value));
    }
  }

  private syncTogglePill(checkbox: HTMLInputElement) {
    checkbox.closest(".toolbar-check")?.classList.toggle("is-active", checkbox.checked);
  }

  /** Strips a single shared `prop=` prefix (e.g. `state=Start` -> `Start`) for cleaner UI labels. */
  private formatShortVariantName(
    name: string,
    variants: Variant[] = this.allVariants,
  ): string {
    if (!name || name === "*") return name;
    if (variants.length === 0) return name;
    let sharedPrefix: string | null = null;
    for (const v of variants) {
      const parts = v.name.split(",");
      if (parts.length !== 1) return name;
      const eq = v.name.indexOf("=");
      if (eq <= 0) return name;
      const prefix = v.name.slice(0, eq + 1);
      if (sharedPrefix === null) {
        sharedPrefix = prefix;
      } else if (sharedPrefix !== prefix) {
        return name;
      }
    }
    if (sharedPrefix && name.startsWith(sharedPrefix)) {
      return name.slice(sharedPrefix.length);
    }
    return name;
  }

  private parseStrictNonNegativeNumber(raw: string): number | null {
    const normalized = raw.trim().replace(",", ".");
    if (!/^\d+(\.\d+)?$/.test(normalized)) return null;
    const val = Number(normalized);
    return Number.isFinite(val) ? val : null;
  }

  private validateNumericFields(): boolean {
    const delayVal = this.parseStrictNonNegativeNumber(this.initialDelayInput.value);
    const delayValid = delayVal !== null && delayVal >= 0;
    this.initialDelayInput.classList.toggle("input-invalid", !delayValid);
    this.initialDelayInput.title = delayValid
      ? "Delay in seconds before the transition starts (minimum 0)"
      : "Invalid delay — enter a number ≥ 0";

    const durVal = this.parseStrictNonNegativeNumber(this.durationInput.value);
    const durValid = durVal !== null && durVal >= 0.01;
    this.durationInput.classList.toggle("input-invalid", !durValid);
    this.durationInput.title = durValid
      ? "Duration of the transition in seconds (minimum 0.01)"
      : "Invalid duration — enter a number ≥ 0.01";

    this.hasInvalidSettings = !delayValid || !durValid;
    return !this.hasInvalidSettings;
  }

  private bindOverflowMenu(
    button: HTMLButtonElement | null,
    menu: HTMLElement | null,
  ) {
    if (!button || !menu) return;

    const setOpen = (open: boolean) => {
      menu.hidden = !open;
      button.setAttribute("aria-expanded", String(open));
    };

    button.addEventListener("click", (e) => {
      e.stopPropagation();
      setOpen(menu.hidden);
    });

    menu.addEventListener("click", (e) => {
      const target = e.target as HTMLElement;
      if (target && target.closest("button")) {
        setOpen(false);
      }
    });

    document.addEventListener(
      "click",
      (e) => {
        if (menu.hidden) return;
        const target = e.target as HTMLElement;
        if (target && !menu.contains(target) && !button.contains(target)) {
          setOpen(false);
        }
      },
      { signal: this.listeners.signal },
    );

    window.addEventListener(
      "keydown",
      (e: KeyboardEvent) => {
        if (e.key === "Escape" && !menu.hidden) {
          setOpen(false);
          button.focus();
        }
      },
      { signal: this.listeners.signal },
    );
  }

  private setupOverflowMenu() {
    this.bindOverflowMenu(this.moreActionsButton, this.moreActionsMenu);
    this.bindOverflowMenu(this.motionMoreButton, this.motionMoreMenu);
  }

  /** Detaches global document/window listeners registered by this panel. */
  public dispose(): void {
    this.listeners.abort();
  }

  public setOverflowMenuOpen(open: boolean) {
    if (!this.moreActionsMenu || !this.moreActionsButton) return;
    this.moreActionsMenu.hidden = !open;
    this.moreActionsButton.setAttribute("aria-expanded", String(open));
  }

  private setupGuardButtons() {
    if (this.guardSaveButton) {
      this.guardSaveButton.addEventListener("click", () => {
        const cb = this.guardCallbacks;
        this.hideUnsavedGuard();
        cb?.onSave();
      });
    }
    if (this.guardDiscardButton) {
      this.guardDiscardButton.addEventListener("click", () => {
        const cb = this.guardCallbacks;
        this.hideUnsavedGuard();
        cb?.onDiscard();
      });
    }
    if (this.guardCancelButton) {
      this.guardCancelButton.addEventListener("click", () => {
        const cb = this.guardCallbacks;
        this.hideUnsavedGuard();
        cb?.onCancel?.();
      });
    }
  }

  /** Shows the inline unsaved-changes confirmation bar. */
  public showUnsavedGuard(
    message: string,
    onSave: () => void,
    onDiscard: () => void,
    onCancel?: () => void,
  ) {
    this.guardCallbacks = { onSave, onDiscard, onCancel };
    if (this.unsavedGuardText) {
      this.unsavedGuardText.textContent = message;
    }
    if (this.unsavedGuard) {
      this.unsavedGuard.hidden = false;
    }
  }

  /** Hides the inline unsaved-changes confirmation bar. */
  public hideUnsavedGuard() {
    this.guardCallbacks = null;
    if (this.unsavedGuard) {
      this.unsavedGuard.hidden = true;
    }
  }

  private setupEventListeners() {
    this.playButton.onclick = () => {
      if (this.playbackController.isPlaying) {
        this.playbackController.pause();
      } else {
        this.playbackController.play();
      }
    };

    window.addEventListener(
      "keydown",
      (e: KeyboardEvent) => {
        const target = e.target as HTMLElement;
        if (
          target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable)
        ) {
          return;
        }
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
          if (
            document.getElementById("panel-transitions")?.hidden ||
            !this.transitionsAvailable
          ) {
            return;
          }
          e.preventDefault();
          if (e.shiftKey) {
            this.emit("redo");
          } else {
            this.emit("undo");
          }
          return;
        }
        if (e.code === "Space" || e.key === " ") {
          // Space plays the transition preview only while the Transitions tab is shown, and never
          // when it is pressed on a tab, where it selects that tab.
          if (
            document.getElementById("panel-transitions")?.hidden ||
            (target &&
              typeof target.closest === "function" &&
              target.closest('[role="tablist"]'))
          ) {
            return;
          }
          // Like the Play button, the shortcut needs something to play.
          if (!this.transitionsAvailable) return;
          e.preventDefault();
          if (this.playbackController.isPlaying) {
            this.playbackController.pause();
          } else {
            this.playbackController.play();
          }
        }
      },
      { signal: this.listeners.signal },
    );

    this.continueCheckbox.onchange = () => {
      this.syncTogglePill(this.continueCheckbox);
      this.playbackController.setContinue(this.continueCheckbox.checked);
    };

    this.throttleUpdatesCheckbox.onchange = () => {
      this.syncTogglePill(this.throttleUpdatesCheckbox);
      this.playbackController.setThrottleUpdates(
        this.throttleUpdatesCheckbox.checked,
      );
    };

    if (this.undoButton) {
      this.undoButton.onclick = () => this.emit("undo");
    }
    if (this.redoButton) {
      this.redoButton.onclick = () => this.emit("redo");
    }

    this.saveButton.onclick = () => {
      if (!this.validateNumericFields()) {
        this.checkPropertiesChanged();
        return;
      }
      this.emit("save", this.getCurrentSettings());
    };
    this.discardButton.onclick = () => this.emit("discard");
    if (this.deleteTransitionButton) {
      this.deleteTransitionButton.onclick = () =>
        this.emit("delete-transition", this.selectedTransitionIndex);
    }
    if (this.newRuleButton) {
      this.newRuleButton.onclick = () => {
        if (!this.transitionsAvailable) return;
        this.emit("new-transition");
      };
    }
    this.exportButton.onclick = () => this.emit("export");
    this.importButton.onclick = () => {
      this.importFileInput.click();
    };
    this.importFileInput.onchange = () => {
      const files = this.importFileInput.files;
      if (files && files[0]) {
        this.emit("import", files[0]);
        this.importFileInput.value = "";
      }
    };
    this.resetButton.onclick = () => this.emit("reset");
    this.pingButton.onclick = () => this.emit("ping");
    this.clearPreviewButton.onclick = () => this.emit("clear-preview");
    if (this.importMotionButton) {
      this.importMotionButton.onclick = () => {
        const mode =
          ENTRY_MODE_UI_ENABLED && this.motionModeSelect?.value === "entry"
            ? "entry"
            : "ambient";
        const repeatType = this.motionRepeatSelect?.value || "LoopForever";
        const direction = this.motionDirectionSelect?.value || "Normal";
        this.emit("import-motion", { mode, repeatType, direction });
      };
    }
    if (this.clearAmbientButton) {
      this.clearAmbientButton.onclick = () => this.emit("clear-ambient-motion");
    }
    this.setupMotionOptions();
    if (this.checkMotionButton) {
      this.checkMotionButton.onclick = () => this.emit("check-motion");
    }

    if (this.transitionSelect) {
      this.transitionSelect.addEventListener("change", () =>
        this.handleTransitionSelectChange(),
      );
    }

    this.selectPreviewFrameButton.onclick = () => {
      const isSelecting =
        this.selectPreviewFrameButton.classList.contains("selecting");
      this.emit("select-preview", isSelecting);
    };

    this.keyframeSelect.addEventListener("change", () => {
      this.emit("frame-changed", parseInt(this.keyframeSelect.value, 10));
    });

    if (this.previewFromSelect) {
      this.previewFromSelect.addEventListener("change", () => {
        this.emit("preview-from-changed", this.previewFromSelect!.value);
      });
    }

    this.fromVariantSelect.addEventListener("change", () => {
      if (this.selectedTransitionIndex < 0) {
        this.checkPropertiesChanged();
      }
      this.emit("from-variant-changed", this.fromVariantSelect.value);
    });

    const onSettingEdited = () => {
      const valid = this.validateNumericFields();
      this.checkPropertiesChanged();
      if (valid) {
        this.emit("settings-draft-changed", this.getCurrentSettings());
      }
    };
    const clampOnBlur = (input: HTMLInputElement, minVal: number) => {
      const parsed = this.parseStrictNonNegativeNumber(input.value);
      if (parsed === null || parsed < minVal) {
        input.value = minVal.toFixed(2);
        onSettingEdited();
      }
    };
    this.animationNameInput.addEventListener("input", onSettingEdited);
    this.initialDelayInput.addEventListener("input", onSettingEdited);
    this.initialDelayInput.addEventListener("blur", () =>
      clampOnBlur(this.initialDelayInput, 0),
    );
    this.durationInput.addEventListener("input", onSettingEdited);
    this.durationInput.addEventListener("blur", () =>
      clampOnBlur(this.durationInput, 0.01),
    );
    this.easingSelect.addEventListener("change", () => {
      this.updateEasingCurveIcon();
      onSettingEdited();
    });
    this.interruptTypeSelect.addEventListener("change", onSettingEdited);
  }

  private setupPlaybackListeners() {
    this.playbackController.on("play", () => {
      this.setPlayButtonState(true);
    });

    this.playbackController.on("pause", () => {
      this.setPlayButtonState(false);
    });

    this.playbackController.on("stop", (...args: unknown[]) => {
      const stopIndex = args[0] as number | undefined;
      this.setPlayButtonState(false);
      if (stopIndex !== undefined && !this.playbackController.isPairMode?.()) {
        this.keyframeSelect.value = String(stopIndex);
        this.emit("playback-stopped", stopIndex);
      }
    });
  }

  /**
   * Updates the panel with the settings from the selected variant.
   * Disables save/discard buttons initially (unless starting a new-rule draft).
   */
  public setVariant(
    variant: Variant | undefined,
    allVariants: Variant[] = [],
    selectedTransitionIndex: number | string = 0,
    preferredPreviewFrom?: string,
  ) {
    this.allVariants = allVariants;
    this.currentVariantName = variant ? variant.name : "";
    this.timelineDirty = false;
    this.browsedOrigin = null;
    this.hideUnsavedGuard();

    this.fromVariantSelect.innerHTML =
      '<option value="*">* (Any Origin)</option>';
    allVariants.forEach((v) => {
      if (v.name !== this.currentVariantName) {
        const option = document.createElement("option");
        option.value = v.name;
        option.textContent = this.formatShortVariantName(v.name, allVariants);
        option.title = v.name;
        this.fromVariantSelect.appendChild(option);
      }
    });

    this.populatePreviewFromSelect(variant, allVariants, preferredPreviewFrom);

    if (!variant) {
      this.currentTransitions = [];
      this.selectedTransitionIndex = 0;
      if (this.transitionSelect) {
        this.transitionSelect.innerHTML = "";
      }
      this.initialSettings = { ...DEFAULT_TRANSITION_SETTINGS };
      this.updateInputs(this.initialSettings);
      this.dirty = false;
      this.saveButton.disabled = true;
      this.discardButton.disabled = true;
      if (this.unsavedIndicator) this.unsavedIndicator.hidden = true;
      this.updateDeleteButtonState();
      this.updateRouteBadge();
      this.updateWildcardPreviewRow();
      this.enforceTransitionAvailability();
      return;
    }

    this.currentTransitions = normalizeVariantTransitions(variant);

    const transitionSelect = this.transitionSelect;
    if (transitionSelect) {
      transitionSelect.innerHTML = "";
      this.currentTransitions.forEach((t, idx) => {
        const option = document.createElement("option");
        option.value = String(idx);
        option.textContent = formatTransitionRuleLabel(t, variant.name);
        transitionSelect.appendChild(option);
      });
      const newOption = document.createElement("option");
      newOption.value = "NEW";
      newOption.textContent = "+ New Rule...";
      transitionSelect.appendChild(newOption);
    }

    if (selectedTransitionIndex === "NEW") {
      this.startNewTransitionDraft();
      return;
    }

    const targetIdx =
      typeof selectedTransitionIndex === "number" &&
      selectedTransitionIndex >= 0 &&
      selectedTransitionIndex < this.currentTransitions.length
        ? selectedTransitionIndex
        : 0;
    this.selectedTransitionIndex = targetIdx;
    if (transitionSelect) {
      transitionSelect.value = String(targetIdx);
    }
    this.loadTransitionAtIndex(targetIdx);
  }

  private populatePreviewFromSelect(
    variant: Variant | undefined,
    allVariants: Variant[],
    preferredPreviewFrom?: string,
  ) {
    if (!this.previewFromSelect) return;
    this.previewFromSelect.innerHTML = "";
    const toName = variant ? variant.name : "";
    const otherVariants = allVariants.filter((v) => v.name !== toName);
    otherVariants.forEach((v) => {
      const opt = document.createElement("option");
      opt.value = v.name;
      opt.textContent = this.formatShortVariantName(v.name, allVariants);
      opt.title = v.name;
      this.previewFromSelect!.appendChild(opt);
    });
    if (otherVariants.length > 0) {
      const toIndex = allVariants.findIndex((v) => v.name === toName);
      const resolvedIdx = resolvePreviewFromIndex(
        allVariants,
        toIndex >= 0 ? toIndex : 0,
        "*",
        preferredPreviewFrom,
      );
      const resolvedName = allVariants[resolvedIdx]?.name;
      if (resolvedName && otherVariants.some((v) => v.name === resolvedName)) {
        this.previewFromSelect.value = resolvedName;
      } else {
        this.previewFromSelect.value = otherVariants[0].name;
      }
    }
  }

  /** Sets the active preview start variant for wildcard (`*`) rules. */
  public setPreviewFromVariant(variantName: string) {
    if (!this.previewFromSelect) return;
    const exists = Array.from(this.previewFromSelect.options).some(
      (opt) => opt.value === variantName,
    );
    if (exists) {
      this.previewFromSelect.value = variantName;
    }
  }

  /** Returns the selected preview start variant for wildcard (`*`) rules. */
  public getPreviewFromVariant(): string {
    return this.previewFromSelect?.value || "";
  }

  /** Enters draft mode for creating a new transition rule on the active To variant. */
  public startNewTransitionDraft(defaultFrom?: string, defaultName?: string) {
    this.selectedTransitionIndex = -1;
    this.browsedOrigin = null;
    if (this.transitionSelect) {
      this.transitionSelect.value = "NEW";
    }
    const chosenFrom =
      defaultFrom &&
      Array.from(this.fromVariantSelect.options).some(
        (opt) => opt.value === defaultFrom,
      )
        ? defaultFrom
        : "*";
    const chosenName = defaultName || "NewTransition";
    this.initialSettings = {
      fromVariant: chosenFrom,
      animationName: chosenName,
      initialDelay: 0,
      duration: 0.3,
      easing: "Linear",
      interruptType: "None",
    };
    this.updateInputs(this.initialSettings);
    this.dirty = true;
    this.saveButton.disabled = false;
    this.discardButton.disabled = false;
    if (this.unsavedIndicator) {
      this.unsavedIndicator.hidden = !this.transitionsAvailable;
    }
    this.updateDeleteButtonState();
    this.updateRouteBadge();
    this.updateWildcardPreviewRow();
    this.enforceTransitionAvailability();
  }

  private loadTransitionAtIndex(idx: number) {
    const matchingTrans = this.currentTransitions[idx];
    this.browsedOrigin = null;
    this.initialSettings = extractSettingsFromTransition(matchingTrans);

    this.updateInputs(this.initialSettings);
    this.timelineDirty = false;
    this.dirty = false;
    this.saveButton.disabled = true;
    this.discardButton.disabled = true;
    if (this.unsavedIndicator) {
      this.unsavedIndicator.hidden = true;
    }
    this.updateDeleteButtonState();
    this.updateRouteBadge();
    this.updateWildcardPreviewRow();
    this.enforceTransitionAvailability();
  }

  private handleTransitionSelectChange() {
    if (!this.transitionSelect) return;
    if (this.transitionSelect.value === "NEW") {
      this.emit("new-transition");
      return;
    }
    const idx = parseInt(this.transitionSelect.value, 10);
    if (!Number.isNaN(idx)) {
      this.emit("transition-selected", idx);
    }
  }

  /** Restores the Rule dropdown visually (used when an unsaved guard cancels a switch). */
  public syncSelectedTransitionUI(index: number) {
    this.selectedTransitionIndex = index;
    if (this.transitionSelect) {
      this.transitionSelect.value = index < 0 ? "NEW" : String(index);
    }
  }

  public getSelectedTransitionIndex(): number {
    return this.selectedTransitionIndex;
  }

  private ensureFromVariantOption(value: string): void {
    if (!value) return;
    const exists = Array.from(this.fromVariantSelect.options).some(
      (opt) => opt.value === value,
    );
    if (!exists) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = `${value} (missing)`;
      this.fromVariantSelect.appendChild(opt);
    }
  }

  /**
   * Sets a concrete `From` variant to browse/preview against the active inherited rule
   * without marking the form dirty. Editing any setting or keyframe thereafter turns the
   * draft dirty and saves as a concrete override for that pair.
   */
  public setBrowsedOrigin(fromValue: string | null) {
    this.browsedOrigin = fromValue;
    if (fromValue !== null) {
      this.ensureFromVariantOption(fromValue);
      this.fromVariantSelect.value = fromValue;
    }
    this.checkPropertiesChanged();
  }

  /** Marks whether timeline/keyframe edits are dirty relative to the saved rule. */
  public setTimelineDirty(dirty: boolean) {
    this.timelineDirty = dirty;
    this.checkPropertiesChanged();
  }

  /** Returns whether there are unsaved changes across settings or custom keyframes. */
  public hasUnsavedChanges(): boolean {
    return this.dirty;
  }

  /**
   * Updates the input fields with the provided settings.
   * @param settings The animation settings to display.
   */
  public updateInputs(settings: AnimationSettings) {
    this.ensureFromVariantOption(settings.fromVariant);
    this.fromVariantSelect.value = settings.fromVariant;
    this.animationNameInput.value = settings.animationName;
    this.initialDelayInput.value = settings.initialDelay.toFixed(2);
    this.durationInput.value = settings.duration.toFixed(2);
    this.easingSelect.value = settings.easing;
    this.interruptTypeSelect.value = settings.interruptType;
    this.updateEasingCurveIcon();
    this.validateNumericFields();
  }

  /**
   * Retrieves the current animation settings from the input fields.
   * @returns The current animation settings.
   */
  public getCurrentSettings(): AnimationSettings {
    return {
      fromVariant: this.fromVariantSelect.value,
      animationName: this.animationNameInput.value,
      initialDelay: parseFloat(this.initialDelayInput.value),
      duration: parseFloat(this.durationInput.value),
      easing: this.easingSelect.value,
      interruptType: this.interruptTypeSelect.value,
    };
  }

  /**
   * Checks if the current settings or timeline keyframes differ from saved state and updates
   * the unified Save/Discard controls and unsaved-changes pill.
   */
  public checkPropertiesChanged() {
    const current = this.getCurrentSettings();
    const initial = this.initialSettings;

    const currentDelay = Number.isFinite(current.initialDelay)
      ? current.initialDelay
      : initial.initialDelay;
    const currentDuration = Number.isFinite(current.duration)
      ? current.duration
      : initial.duration;

    const effectiveInitial: AnimationSettings = this.browsedOrigin
      ? { ...initial, fromVariant: this.browsedOrigin }
      : initial;

    const formChanged = !areSettingsEqual(
      {
        ...current,
        initialDelay: currentDelay,
        duration: currentDuration,
      },
      effectiveInitial,
    );

    const isDirty =
      formChanged ||
      this.timelineDirty ||
      this.selectedTransitionIndex < 0 ||
      this.hasInvalidSettings;
    this.dirty = isDirty;

    this.saveButton.disabled = !isDirty || this.hasInvalidSettings;
    this.discardButton.disabled = !isDirty;
    if (this.unsavedIndicator) {
      this.unsavedIndicator.hidden = !isDirty || !this.transitionsAvailable;
    }
    this.updateRouteBadge();
    this.updateWildcardPreviewRow();
    this.enforceTransitionAvailability();
  }

  private updateRouteBadge() {
    if (!this.transitionRouteBadge) return;
    if (!this.transitionsAvailable || !this.currentVariantName) {
      this.transitionRouteBadge.textContent = "";
      this.transitionRouteBadge.title = "";
      return;
    }
    const rawFrom = this.fromVariantSelect.value || "*";
    const rawTo = this.currentVariantName;
    const shortFrom = this.formatShortVariantName(rawFrom);
    const shortTo = this.formatShortVariantName(rawTo);
    if (
      this.browsedOrigin &&
      !this.dirty &&
      this.initialSettings.fromVariant === "*"
    ) {
      this.transitionRouteBadge.textContent = `${shortFrom} → ${shortTo} (via *)`;
      this.transitionRouteBadge.title = `Previewing ${rawFrom} → ${rawTo} using inherited * rule. Edit any setting or keyframe and click Save to create an override.`;
    } else {
      this.transitionRouteBadge.textContent = `${shortFrom} → ${shortTo}`;
      this.transitionRouteBadge.title = `Transition rule: ${rawFrom} → ${rawTo}`;
    }
  }

  private updateWildcardPreviewRow() {
    if (!this.wildcardPreviewRow) return;
    const isWildcard = this.fromVariantSelect.value === "*";
    const hasAlternatives = this.allVariants.length > 1;
    this.wildcardPreviewRow.hidden =
      !isWildcard || !hasAlternatives || !this.transitionsAvailable;
  }

  private updateDeleteButtonState() {
    if (!this.deleteTransitionButton) return;
    const isNew = this.selectedTransitionIndex < 0;
    const isLastRule = this.currentTransitions.length <= 1;
    this.deleteTransitionButton.disabled = isNew || isLastRule;
    if (isNew) {
      this.deleteTransitionButton.title =
        "Unsaved rule — click Discard to cancel creating it.";
    } else if (isLastRule) {
      this.deleteTransitionButton.title =
        "Each variant keeps at least one transition rule.";
    } else {
      this.deleteTransitionButton.title = "Delete this transition rule";
    }
  }

  /**
   * Updates the target ("To") variant selector dropdown.
   * @param variants The list of available variants.
   * @param currentIndex The index of the currently selected variant.
   */
  public updateKeyframeSelector(variants: Variant[], currentIndex: number) {
    this.keyframeSelect.innerHTML = "";
    variants.forEach((variant, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = this.formatShortVariantName(variant.name, variants);
      option.title = variant.name;
      this.keyframeSelect.appendChild(option);
    });
    this.keyframeSelect.value = String(currentIndex);
  }

  /**
   * Updates the state and UI of the preview frame selection button.
   * @param isSelecting Whether selection mode is active.
   * @param name Optional name of the selected preview frame to display.
   */
  public setSelectingPreview(isSelecting: boolean, name?: string) {
    if (isSelecting) {
      this.selectPreviewFrameButton.classList.add("selecting");
      this.selectPreviewFrameButton.textContent = "Selecting Preview Frame...";
    } else {
      this.selectPreviewFrameButton.classList.remove("selecting");
      if (name) {
        this.selectPreviewFrameButton.textContent = name;
        this.selectPreviewFrameButton.title = `Preview frame: ${name}. Click to change.`;
      } else {
        this.selectPreviewFrameButton.textContent = "Select Preview Frame";
        this.selectPreviewFrameButton.title =
          "Choose which frame on the canvas renders the live transition preview";
      }
    }
  }

  /**
   * Sets the state of the 'Continue' (loop) checkbox.
   * @param checked Whether playback should continue looping.
   */
  public setContinue(checked: boolean) {
    this.continueCheckbox.checked = checked;
    this.syncTogglePill(this.continueCheckbox);
    this.playbackController.setContinue(checked);
  }

  /** Enables or disables the Undo and Redo draft history buttons. */
  public setUndoRedoState(canUndo: boolean, canRedo: boolean) {
    if (this.undoButton) {
      this.undoButton.disabled = !canUndo || !this.transitionsAvailable;
    }
    if (this.redoButton) {
      this.redoButton.disabled = !canRedo || !this.transitionsAvailable;
    }
  }

  /**
   * Sets the currently selected frame in the dropdown.
   * @param index The index of the frame to select.
   */
  public setSelectedFrame(index: number) {
    this.keyframeSelect.value = String(index);
  }

  /**
   * The Mode, Repeat and Direction selects belong to the Entry export mode. They are hidden when
   * that mode is switched off. Repeat and Direction are only used by Entry: an Ambient import
   * keeps the repeat and the direction that each layer already has.
   */
  private setupMotionOptions() {
    const options = document.getElementById("motion-options");
    if (options) {
      options.hidden = !ENTRY_MODE_UI_ENABLED;
    }
    const update = () => {
      const entry = this.motionModeSelect?.value === "entry";
      for (const select of [
        this.motionRepeatSelect,
        this.motionDirectionSelect,
      ]) {
        if (!select) continue;
        select.disabled = !entry;
        select.title = entry
          ? "Used for the Entry transition"
          : "Only used by Entry mode. Ambient keeps the repeat and direction each layer already has.";
      }
    };
    if (this.motionModeSelect) {
      this.motionModeSelect.addEventListener("change", update);
    }
    update();
  }

  /**
   * Tells the panel whether the selection on the canvas is one that the transition editor can
   * work on: exactly one layer that belongs to a component or a component set. Controls that need
   * a component are disabled and the timeline/properties blocks are marked `inert` while invalid;
   * the Motion tab stays untouched.
   */
  public setTransitionSelection(
    state: TransitionSelectionState,
    customHint?: string,
  ) {
    this.transitionsAvailable = state.valid;
    const hintText = state.valid
      ? ""
      : customHint || transitionSelectionHint(state);
    if (this.transitionHint) {
      this.transitionHint.textContent = hintText;
      this.transitionHint.hidden = state.valid;
    }
    const workspace = document.getElementById("transitions-workspace");
    if (workspace) workspace.hidden = !state.valid;
    const emptyState = document.getElementById("transitions-empty-state");
    if (emptyState) emptyState.hidden = state.valid;
    const emptySubtitle = document.getElementById("empty-state-subtitle");
    if (emptySubtitle && !state.valid) {
      emptySubtitle.textContent =
        !customHint && state.count === 0
          ? "Pick any component set on the canvas to choreograph smooth transitions between its states."
          : hintText;
    }
    const undoRedoGroup = document.getElementById("undo-redo-group");
    if (undoRedoGroup) undoRedoGroup.hidden = !state.valid;
    this.discardButton.hidden = !state.valid;
    this.saveButton.hidden = !state.valid;
    for (const id of [
      "timeline-container",
      "animation-properties",
      "keyframe-properties",
      "animation-section-properties",
    ]) {
      const block = document.getElementById(id);
      if (!block) continue;
      if (state.valid) {
        block.removeAttribute("inert");
      } else {
        block.setAttribute("inert", "");
      }
    }
    if (state.valid) {
      for (const control of this.transitionControls()) {
        control.disabled = false;
      }
      // The buttons of the properties form follow the form again.
      this.checkPropertiesChanged();
      this.updateDeleteButtonState();
    } else {
      this.hideUnsavedGuard();
      if (this.unsavedIndicator) {
        this.unsavedIndicator.hidden = true;
      }
      if (this.wildcardPreviewRow) {
        this.wildcardPreviewRow.hidden = true;
      }
      this.updateRouteBadge();
      this.enforceTransitionAvailability();
    }
  }

  /** The controls that work only with one component or variant selected. */
  private transitionControls(): Array<
    HTMLButtonElement | HTMLInputElement | HTMLSelectElement
  > {
    const controls: Array<
      | HTMLButtonElement
      | HTMLInputElement
      | HTMLSelectElement
      | null
      | undefined
    > = [
      this.playButton,
      this.exportButton,
      this.importButton,
      this.resetButton,
      this.keyframeSelect,
      this.transitionSelect,
      this.fromVariantSelect,
      this.previewFromSelect,
      this.newRuleButton,
      this.animationNameInput,
      this.initialDelayInput,
      this.durationInput,
      this.easingSelect,
      this.interruptTypeSelect,
      this.saveButton,
      this.discardButton,
      this.undoButton,
      this.redoButton,
      this.deleteTransitionButton,
    ];
    return controls.filter(
      (
        control,
      ): control is HTMLButtonElement | HTMLInputElement | HTMLSelectElement =>
        !!control,
    );
  }

  /**
   * Keeps the transition controls switched off while there is nothing to edit. Called after
   * every place that sets the state of Save, Discard or Delete.
   */
  private enforceTransitionAvailability() {
    if (this.transitionsAvailable) return;
    for (const control of this.transitionControls()) {
      control.disabled = true;
    }
  }

  /**
   * Tells the panel how many layers are selected on the canvas. "Clear selected" works on the
   * selection, so it is switched off while nothing is selected.
   */
  public setMotionSelectionCount(count: number) {
    const button = this.clearAmbientButton;
    if (!button) return;
    button.disabled = count === 0;
    button.title =
      count === 0
        ? "Select layers on the canvas first. Clears what was imported for them and for the layers inside them."
        : `Remove what was imported from the ${count === 1 ? "selected layer" : `${count} selected layers`} and from the layers inside ${count === 1 ? "it" : "them"}`;
  }

  /** Sets the icon state and accessible label of the icon-only play button. */
  private setPlayButtonState(playing: boolean) {
    this.playButton.textContent = "";
    this.playButton.setAttribute("aria-label", playing ? "Pause" : "Play");
    this.playButton.title = playing
      ? "Pause live preview (Space)"
      : "Play live preview (Space)";
    this.playButton.classList.toggle("is-playing", playing);
  }

  /**
   * Displays the one-line status of the most recent Figma Motion action. The status area shows a
   * single line, so the full text is also set as its tooltip.
   */
  public setMotionStatus(message: string) {
    if (this.motionStatusDisplay) {
      this.motionStatusDisplay.textContent = message;
      this.motionStatusDisplay.title = message;
    }
  }
}
