# Viewport-fit layout

Web shell is constrained to the visible viewport, including mobile visualViewport changes. Library capacity is measured from available grid dimensions with previous/next pagination. Compact screens use direct collection shortcuts and a separate details/source dialog. Long album, person, duplicate and membership lists are paginated; hidden checkbox nodes retain selection. Photo details switch between preview and organize on short screens. Native Flutter screens and very small/zoomed browser windows remain separate verification work. Test viewport matrix: 360x640, 390x844, 768x1024, 1280x720, 1440x900. Actual browser CI pending.

Populated-library browser fixture adds 30 albums and 45 media metadata records in a disposable browser context, verifies grid tiles fit inside the available viewport and album pagination remains accessible at five screen dimensions. No production data touched. Test run pending.
