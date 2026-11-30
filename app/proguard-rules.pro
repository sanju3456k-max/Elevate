# Keep Kotlin Serialization & Firebase data models
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod
-keepclassmembers class * {
    @kotlinx.serialization.Serializable <fields>;
}
-keep class com.example.elevate.data.model.** { *; }

# Keep WebView JS bridge methods
-keepclassmembers class com.example.elevate.ui.player.** {
    @android.webkit.JavascriptInterface <methods>;
}
