# FAH CONNECTOR — CHROME EXTENSION SETUP GUIDE

## Step-by-Step Installation (30 Seconds)

1. **Download the Extension Package**:
   - In FAH AI Video Studio, open the **Extension Manager** module or click "Download Extension (.ZIP)".
   - Save `fah-connector-v1.0.0.zip` to your computer and extract it into a folder.

2. **Open Chrome Extensions**:
   - In Google Chrome, go to:
     ```text
     chrome://extensions
     ```

3. **Enable Developer Mode**:
   - Toggle the switch labeled **Developer mode** in the top-right corner.

4. **Load Unpacked Extension**:
   - Click the **Load unpacked** button in the top-left corner.
   - Select the folder containing `manifest.json`.

5. **Authorize Tabs**:
   - Open [Google Flow](https://flow.google) in one tab.
   - Open [Google AI Studio](https://aistudio.google.com) in another tab.
   - Click **Test Handshake** in FAH AI Video Studio.

Both tabs will show a green "Ready" status and the Production Queue will dispatch jobs automatically.
