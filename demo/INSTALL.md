# Try Firelens in Chrome

1. Unzip this download. In desktop Google Chrome, open `chrome://extensions`.
2. Enable **Developer mode**, choose **Load unpacked**, and select the **Firelens** folder from the download.
3. Open the [HTTPS practice form](https://firelens-practice.vercel.app/). Open Firelens from the Chrome toolbar and allow it to read this site.
4. Keep **Automatic hybrid** selected and check **Allow redacted task context to go to cloud Gemini**. Firelens prefers Nano when it is ready. The approved cloud route handles profiles without it.
5. To try the **Need help?** popup, leave the form blank and do this **before** starting guidance. Turn on **Offer help when I’m stuck**, then press the disabled **Submit registration** button twice in quick succession. Choose **Need help? → Show me** to go to the goal field in the sidebar. Turn on **Show confusion detection** to see the live score and particles.
6. Start guidance using **Complete the sample business registration form**. Enter **Apex Innovations LLC** and **contact@example.com** as the cues appear. Click **Submit registration** when enabled. The form runs locally in your browser and displays **Registration complete** on success.

If Nano is being downloaded, the sidebar reports progress. You can choose **Cloud only** and approve cloud guidance on the practice page while the download runs, or choose **On-device only** to wait without sending page context. **Scan & inference activity** shows the inference source and why a route changed.

If the practice page reports cloud access is unavailable, the hosted evaluator is waiting for its Firebase App Check configuration or the service is temporarily unavailable.
