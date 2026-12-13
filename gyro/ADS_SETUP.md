# Gyro advertising

Monetag Direct Link 12477554 opens only on an explicit View ad click. Only the shared player home includes the HTTPS link. Android and Windows hand external navigation to the default browser. No reward, notification permission, or automatic redirect is associated with this link. Do not test by generating ad clicks.

The download page only embeds In-Page Push 12477534. The shared Android, Windows and web player home also embeds Vignette 12481995. Set GYRO_MONETAG_LANDING_IPP=0 to disable both. First popup request as soon as the page is ready. Further attempts start 20 seconds after dismissal or timeout and require an active player home with no open popup or dialog.

Serve only gyro/ad-host on the dedicated gyro-esports-offers.onrender.com static site. Never move these scripts onto the player origin. Use a separate cross-origin frame with restricted device permissions. The provider does not serve these formats in sandboxed frames. Navigation after a click is subject to browser or native shell restrictions. Do not click live ads during testing.

The banner stays mounted once. Monetag controls subsequent delivery. The static Gyro promotion fills gaps without requesting additional impressions.
