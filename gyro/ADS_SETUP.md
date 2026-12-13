# Gyro advertising

Monetag Direct Link 12477554 opens only on an explicit View ad click. The landing page and shared player home use a normal HTTPS link. Android and Windows hand external navigation to the default browser. No reward, notification permission, or automatic redirect is associated with this link. Do not test by generating ad clicks.

The web download page and shared Android, Windows and web player home embed In-Page Push 12477534 and Vignette 12481995. Set GYRO_MONETAG_LANDING_IPP=0 to disable both. First popup check after 25 seconds. Further attempts are spaced at least two minutes apart and require an active home or download page with no open popup or dialog.

Serve only gyro/ad-host on the dedicated gyro-esports-offers.onrender.com static site. Never move these scripts onto the player origin. Use a separate cross-origin frame with restricted device permissions. The provider does not serve these formats in sandboxed frames. Navigation after a click is subject to browser or native shell restrictions. Do not click live ads during testing.
