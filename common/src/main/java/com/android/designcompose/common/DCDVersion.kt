/*
 * Copyright 2023 Google LLC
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

package com.android.designcompose.common

// LINT.IfChange
// Current serialized doc version
const val FSAAS_DOC_VERSION = 29
// LINT.ThenChange(crates/dc_bundle/src/definition.rs)

// Minimum .dcf version where Figma REST Smart Animate variant transitions are importer-resolved
// into AnimationOverride matrices so runtimes do not invoke legacy runtime REST fallbacks.
const val MIN_IMPORTER_RESOLVED_OVERRIDE_DC_VERSION = 29
