/*
 * Copyright 2025 Google LLC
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

package com.android.designcompose

import androidx.compose.animation.core.tween
import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class DesignDocSettingsTest {

    @Test
    fun testDesignDocSettings() {
        val settings = DesignDocSettings()
        assertThat(settings.customVariantTransition).isNull()
        assertThat(settings.variableTransition).isNull()
    }

    @Test
    fun testDesignDocSettingsWithVariableTransition() {
        val spec = tween<Float>(durationMillis = 500)
        val settings = DesignDocSettings(variableTransition = spec)
        assertThat(settings.customVariantTransition).isNull()
        assertThat(settings.variableTransition).isEqualTo(spec)
    }
}
