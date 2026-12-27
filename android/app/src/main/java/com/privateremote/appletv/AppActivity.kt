package com.privateremote.appletv

import com.privateremote.appletv.settings.AppIcon

/** The whole app. The home screen opens it through one of the manifest's aliases, which carry the icons. */
class AppActivity : RemoteActivity() {

  /**
   * Returns the name of the main component registered from JavaScript. This is used to schedule
   * rendering of the component.
   */
  override fun getMainComponentName(): String = "AppleTVRemote"

  override fun onStop() {
    super.onStop()
    if (!isChangingConfigurations) AppIcon.apply(this)
  }
}
