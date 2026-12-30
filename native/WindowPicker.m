#import <Foundation/Foundation.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#include <node_api.h>

// Electron presents the shared system picker and owns the video stream.
// This module only constrains the picker and reads back its configuration.
static BOOL checkPicker(BOOL configure) {
  if (![NSThread isMainThread]) return NO;
  if (@available(macOS 15.0, *)) {
    NSString *bundleID = NSBundle.mainBundle.bundleIdentifier;
    if (!bundleID.length) return NO;
    SCContentSharingPicker *picker = SCContentSharingPicker.sharedPicker;
    if (configure) {
      SCContentSharingPickerConfiguration *settings = [SCContentSharingPickerConfiguration new];
      settings.allowedPickerModes = SCContentSharingPickerModeSingleWindow;
      settings.excludedBundleIDs = @[bundleID];
      settings.allowsChangingSelectedContent = NO;
      picker.defaultConfiguration = settings;
    }
    SCContentSharingPickerConfiguration *actual = picker.defaultConfiguration;
    return (configure || picker.isActive) &&
           actual.allowedPickerModes == SCContentSharingPickerModeSingleWindow &&
           [actual.excludedBundleIDs containsObject:bundleID] &&
           !actual.allowsChangingSelectedContent;
  }
  return NO;
}

static napi_value result(napi_env env, BOOL configure) {
  @autoreleasepool {
    BOOL ok = NO;
    @try {
      ok = checkPicker(configure);
    } @catch (NSException *exception) {
      // Reject native selection if ScreenCaptureKit cannot enforce the limits.
    }
    napi_value value;
    return napi_get_boolean(env, ok, &value) == napi_ok ? value : NULL;
  }
}

static napi_value configure(napi_env env, napi_callback_info info) {
  return result(env, YES);
}

static napi_value isActive(napi_env env, napi_callback_info info) {
  return result(env, NO);
}

NAPI_MODULE_INIT() {
  const napi_property_descriptor methods[] = {
    {.utf8name = "configure", .method = configure},
    {.utf8name = "isActive", .method = isActive},
  };
  return napi_define_properties(env, exports, 2, methods) == napi_ok ? exports : NULL;
}
