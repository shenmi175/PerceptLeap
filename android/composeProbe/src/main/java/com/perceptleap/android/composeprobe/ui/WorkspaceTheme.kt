package com.perceptleap.android.composeprobe.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

internal object WorkspaceDesign {
    val Horizontal = 20.dp
    val Small = 8.dp
    val Medium = 12.dp
    val Large = 20.dp
    val TouchTarget = 48.dp
    val TopBar = 52.dp
    val Row = 62.dp
    val Icon = 22.dp
    val CompactIcon = 20.dp
}

private val lightWorkspace = lightColorScheme(
    primary = Color(0xFF245F9E),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFD9EAFC),
    onPrimaryContainer = Color(0xFF0A355E),
    secondary = Color(0xFF49617A),
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFE5EDF6),
    onSecondaryContainer = Color(0xFF243B53),
    tertiary = Color(0xFF655427),
    tertiaryContainer = Color(0xFFF6EACC),
    onTertiaryContainer = Color(0xFF483616),
    background = Color(0xFFFFFEFC),
    onBackground = Color(0xFF23211D),
    surface = Color(0xFFFFFEFC),
    onSurface = Color(0xFF23211D),
    surfaceDim = Color(0xFFEAE5DD),
    surfaceBright = Color(0xFFFFFFFF),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFF9F7F2),
    surfaceContainer = Color(0xFFF4F1EC),
    surfaceContainerHigh = Color(0xFFEFEAE2),
    surfaceContainerHighest = Color(0xFFE8E2D8),
    onSurfaceVariant = Color(0xFF5D5952),
    outline = Color(0xFF777269),
    outlineVariant = Color(0xFFE3DED5),
)

private val darkWorkspace = darkColorScheme(
    primary = Color(0xFF9BC9F6),
    onPrimary = Color(0xFF073154),
    primaryContainer = Color(0xFF173D62),
    onPrimaryContainer = Color(0xFFD0E6FF),
    secondary = Color(0xFFB5CCE3),
    onSecondary = Color(0xFF203548),
    secondaryContainer = Color(0xFF24394E),
    onSecondaryContainer = Color(0xFFD5E4F5),
    tertiary = Color(0xFFE9CA83),
    tertiaryContainer = Color(0xFF4C3C1E),
    onTertiaryContainer = Color(0xFFFFE8B4),
    background = Color(0xFF191919),
    onBackground = Color(0xFFF2EFEB),
    surface = Color(0xFF191919),
    onSurface = Color(0xFFF2EFEB),
    surfaceDim = Color(0xFF181818),
    surfaceBright = Color(0xFF363432),
    surfaceContainerLowest = Color(0xFF141414),
    surfaceContainerLow = Color(0xFF20201F),
    surfaceContainer = Color(0xFF272625),
    surfaceContainerHigh = Color(0xFF302E2C),
    surfaceContainerHighest = Color(0xFF3A3835),
    onSurfaceVariant = Color(0xFFB5B1AC),
    outline = Color(0xFF99938B),
    outlineVariant = Color(0xFF3B3937),
)

private val workspaceType = Typography(
    headlineLarge = TextStyle(fontWeight = FontWeight.SemiBold, fontSize = 26.sp, lineHeight = 32.sp),
    headlineMedium = TextStyle(fontWeight = FontWeight.SemiBold, fontSize = 29.sp, lineHeight = 36.sp),
    headlineSmall = TextStyle(fontWeight = FontWeight.SemiBold, fontSize = 20.sp, lineHeight = 26.sp),
    titleLarge = TextStyle(fontWeight = FontWeight.SemiBold, fontSize = 18.sp, lineHeight = 24.sp),
    titleMedium = TextStyle(fontWeight = FontWeight.SemiBold, fontSize = 16.sp, lineHeight = 23.sp),
    titleSmall = TextStyle(fontWeight = FontWeight.Medium, fontSize = 14.sp, lineHeight = 20.sp),
    labelLarge = TextStyle(fontWeight = FontWeight.Medium, fontSize = 14.sp, lineHeight = 20.sp),
    labelMedium = TextStyle(fontWeight = FontWeight.Medium, fontSize = 12.sp, lineHeight = 17.sp),
    bodySmall = TextStyle(fontSize = 13.sp, lineHeight = 18.sp),
)

private val workspaceShapes = Shapes(
    extraSmall = RoundedCornerShape(4.dp),
    small = RoundedCornerShape(8.dp),
    medium = RoundedCornerShape(12.dp),
    large = RoundedCornerShape(18.dp),
    extraLarge = RoundedCornerShape(24.dp),
)

@Composable
fun PerceptLeapTheme(theme: ThemeMode, content: @Composable () -> Unit) {
    val dark = when (theme) {
        ThemeMode.System -> isSystemInDarkTheme()
        ThemeMode.Light -> false
        ThemeMode.Dark -> true
    }
    MaterialTheme(
        colorScheme = if (dark) darkWorkspace else lightWorkspace,
        typography = workspaceType,
        shapes = workspaceShapes,
        content = content,
    )
}
