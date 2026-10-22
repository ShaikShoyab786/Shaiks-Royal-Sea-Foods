# Background notification verification

## Result

The browser-level checks exercise the customer, admin, and executive notification settings pages, request browser permission, register the service worker, create and save a subscription, remove that subscription, and verify that the worker displays a push payload and opens its linked order.

These checks use mocked browser push APIs and mocked API responses. They do **not** prove delivery through a browser push service, display by the operating system while the app is backgrounded or closed, or sound/vibration on physical hardware. No physical iPhone, Android device, or desktop notification session was available in this environment.

The API implementation persists notification preferences per account and checks the notifications-enabled preference before sending web push. The in-app alert runtime checks notifications, sound, and vibration preferences separately. Sound and vibration settings apply only while the portal is open; background behavior is controlled by the browser and device.

## Platform support and limits

- The page reports the browser as unsupported when Service Worker, Push API, or Notifications API is missing. Push also requires a secure origin (HTTPS, with localhost treated as secure by browsers).
- Current desktop Chromium was used for the simulated browser checks. Firefox, Edge, Safari on macOS, and mobile browsers were not physically tested.
- Safari on iOS/iPadOS 16.4 or later supports Web Push for web apps added to the Home Screen; open the installed Home Screen app before enabling alerts. Safari in a normal browser tab on iPhone/iPad is not a supported Web Push setup.
- Browsers/devices without the Vibration API simply skip vibration. The app does not control sound or vibration for background notifications.
- If the server's push configuration is unavailable, the page disables setup and shows that background notifications are not configured.

Platform references: [Apple Web Push documentation](https://developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers), [MDN Service Worker API](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API), and [MDN PushManager](https://developer.mozilla.org/en-US/docs/Web/API/PushManager).

## User setup steps

1. Sign in to the customer, admin, or executive account on the browser/device that should receive alerts.
2. Open **Notifications** and leave **Notifications** switched on.
3. Select **Enable on this browser**, then allow the browser permission prompt.
4. On iPhone or iPad, add the site to the Home Screen, open it from that icon, then repeat step 3.
5. To remove this browser's registration, choose **Disable on this browser**. To mute all alert delivery for the account, turn **Notifications** off; saved alerts remain in the in-app list.

## Physical-device release checklist

Use test accounts and test orders, not real customer orders. On desktop Chrome or Edge, repeat the setup steps for each role and run the following:

| Role | Trigger a test alert |
| --- | --- |
| Customer | Place a test order, then update its status from the admin account |
| Admin | Place a test customer order |
| Executive | Assign a test order to the executive |

For each account, verify delivery with the portal backgrounded, then with its tab closed while the browser remains open. Click the notification and confirm it opens the expected order. Turn **Notifications** off and trigger another test event; confirm no push arrives. With the portal open, use **Test sound and vibration** and verify that disabling Sound/Vibration suppresses the corresponding in-app effect. Desktop browsers generally do not expose vibration, so lack of vibration on desktop is expected.

The browser push endpoint is unique and registration for a different account reassigns it to that account. Use separate browser profiles for the three roles, or disable the subscription before switching accounts. Record browser/OS versions and outcomes; do not include push keys or subscription tokens in test notes.

On actual iOS/iPadOS and Android devices, repeat setup and delivery/click checks separately. On iPhone or iPad, add the site to the Home Screen and open it from that icon before enabling notifications. Do not mark a platform verified until its physical-device checks pass.
