namespace Other;

internal static class JapaneseLocalization
{
    private static readonly IReadOnlyDictionary<string, string> Translations =
        new Dictionary<string, string>(StringComparer.Ordinal)
        {
            ["Aim Assist"] = "エイムアシスト",
            ["Constant AI Tracking"] = "AIで常時追跡",
            ["Sticky Aim"] = "ターゲット固定追従",
            ["Aim Config"] = "エイム設定",
            ["Predictions"] = "予測設定",
            ["Auto Trigger"] = "自動射撃",
            ["FOV Config"] = "視野範囲設定",
            ["ESP Config"] = "検出表示設定",
            ["Model Settings"] = "モデル設定",
            ["Settings Menu"] = "各種設定",
            ["Screen Settings"] = "画面設定",
            ["Theme Settings"] = "テーマ設定",
            ["Image Size"] = "画像サイズ",
            ["Target Class"] = "ターゲット種類",
            ["AI Minimum Confidence"] = "AI最小信頼度",
            ["% Confidence"] = "% 信頼度",
            ["Enable Model Switch Keybind"] = "モデル切替キーを有効化",
            ["Model Switch Keybind"] = "モデル切替キー",
            ["Emergency Stop Keybind"] = "緊急停止キー",
            ["Collect Data While Playing"] = "プレイ中にデータを収集",
            ["Auto Label Data"] = "データを自動ラベル付け",
            ["Mouse Background Effect"] = "マウス背景エフェクト",
            ["UI TopMost"] = "ウィンドウを最前面に表示",
            ["Debug Mode"] = "デバッグモード",
            ["Save Config"] = "設定を保存",
            ["Screen Capture Method"] = "画面キャプチャ方式",
            ["StreamGuard"] = "配信時にオーバーレイを隠す",
            ["Refresh Displays"] = "モニター一覧を更新",
            ["Sticky Aim Threshold"] = "追従切替しきい値",
            ["Pixels"] = "ピクセル",
            ["Aim Keybind"] = "エイムキー",
            ["Second Aim Keybind"] = "サブエイムキー",
            ["Mouse Movement Method"] = "マウス移動方式",
            ["Movement Path"] = "移動経路",
            ["Detection Area Type"] = "ターゲット選択方式",
            ["Aiming Boundaries Alignment"] = "照準位置",
            ["Mouse Sensitivity (+/-)"] = "マウス感度 (+/-)",
            ["Sensitivity"] = "感度",
            ["Mouse Jitter"] = "照準の揺らぎ",
            ["Jitter"] = "揺らぎ",
            ["Y Axis Percentage Adjustment"] = "Y軸を割合で調整",
            ["X Axis Percentage Adjustment"] = "X軸を割合で調整",
            ["Y Offset (Up/Down)"] = "Yオフセット (上下)",
            ["X Offset (Left/Right)"] = "Xオフセット (左右)",
            ["Y Offset (%)"] = "Yオフセット (%)",
            ["X Offset (%)"] = "Xオフセット (%)",
            ["Offset"] = "オフセット",
            ["Percent"] = "割合",
            ["Prediction Method"] = "予測方式",
            ["Kalman Lead Time"] = "カルマン予測時間",
            ["WiseTheFox Lead Time"] = "WiseTheFox予測時間",
            ["Shalloe Lead Multiplier"] = "Shalloe予測倍率",
            ["EMA Smoothening"] = "EMA平滑化",
            ["Seconds"] = "秒",
            ["Frames"] = "フレーム",
            ["Amount"] = "量",
            ["Auto Trigger Delay"] = "自動射撃までの遅延",
            ["Cursor Check"] = "カーソル位置を確認",
            ["Spray Mode"] = "連射モード",
            ["FOV"] = "視野範囲 (FOV)",
            ["Dynamic FOV"] = "動的FOV",
            ["Third Person Support"] = "三人称視点に対応",
            ["Dynamic FOV Keybind"] = "動的FOV切替キー",
            ["FOV Style"] = "FOVの形状",
            ["FOV Size"] = "FOVサイズ",
            ["Dynamic FOV Size"] = "動的FOVサイズ",
            ["Size"] = "サイズ",
            ["Show Detected Player"] = "検出対象を表示",
            ["Show AI Confidence"] = "AI信頼度を表示",
            ["Show Tracers"] = "追跡線を表示",
            ["Tracer Position"] = "追跡線の開始位置",
            ["AI Confidence Font Size"] = "AI信頼度の文字サイズ",
            ["Corner Radius"] = "角の丸み",
            ["Border Thickness"] = "枠線の太さ",
            ["Opacity"] = "不透明度",
            ["Detected Player Color"] = "検出枠の色",
            ["FOV Color"] = "FOVの色",
            ["Theme Color"] = "テーマカラー",
            ["Brightness"] = "明るさ",
            ["Current Theme Color"] = "現在のテーマカラー",
            ["Media Control"] = "メディア操作",
            ["Drag & Drop Media Here"] = "メディアをここにドラッグ＆ドロップ",
            ["Focus Display"] = "対象モニター",
            ["Primary Display Selected"] = "メインモニターを選択中",
            ["No displays detected"] = "モニターが見つかりません",
            ["Primary"] = "メイン",
            ["Change Aim Keybind"] = "エイムキーを変更",
            ["Refresh"] = "更新",
            ["Loading store..."] = "一覧を読み込み中...",
            ["Failed to load store"] = "一覧を読み込めませんでした",
            ["Radius"] = "半径",
            ["Thickness"] = "太さ",
            ["Local Models"] = "ローカルモデル",
            ["Local Configs"] = "ローカル設定",
            ["Downloadable Models"] = "モデルをダウンロード",
            ["Downloadable Configs"] = "設定をダウンロード",
            ["Loaded Model: N/A"] = "読み込み済みモデル: なし",
            ["Loaded Config: N/A"] = "読み込み済み設定: なし",
            ["Best Confidence"] = "信頼度が最も高い対象",
            ["Mouse Event"] = "マウスイベント",
            ["Razer Synapse (Require Razer Peripheral)"] = "Razer Synapse (Razer製デバイスが必要)",
            ["ddxoft Virtual Input Driver"] = "ddxoft仮想入力ドライバー",
            ["Cubic Bezier"] = "三次ベジェ曲線",
            ["Exponential"] = "指数",
            ["Linear"] = "直線",
            ["Adaptive"] = "適応型",
            ["Perlin Noise"] = "パーリンノイズ",
            ["Closest to Center Screen"] = "画面中央に最も近い対象",
            ["Closest to Mouse"] = "マウスに最も近い対象",
            ["Center"] = "中央",
            ["Top"] = "上",
            ["Bottom"] = "下",
            ["Middle"] = "中央",
            ["Kalman Filter"] = "カルマンフィルター",
            ["Shall0e's Prediction"] = "Shall0eの予測",
            ["wisethef0x's EMA Prediction"] = "wisethef0xのEMA予測",
            ["Circle"] = "円",
            ["Rectangle"] = "四角形",
            ["There is no downloadable models at the moment, please check again later."] = "現在ダウンロードできるモデルはありません。後でもう一度確認してください。",
            ["There is no downloadable configs at the moment, please check again later."] = "現在ダウンロードできる設定はありません。後でもう一度確認してください。",
            ["Turn aim assist on or off. You must load a model first."] = "エイムアシストのオン／オフを切り替えます。先にモデルを読み込んでください。",
            ["Always track targets without holding a key. When off, you must hold the aim keybind."] = "キーを押さずにターゲットを追跡します。オフの場合はエイムキーを押し続けます。",
            ["Lock onto a target until it moves out of range instead of switching targets."] = "ターゲットが範囲外になるまで追従し、別の対象への切替を抑えます。",
            ["How far a target must move before switching to a new one. Higher = stays locked longer."] = "別の対象へ切り替えるまでの移動距離です。値を大きくすると追従を維持しやすくなります。",
            ["The key you hold to activate aim assist."] = "押している間、エイムアシストを有効にするキーです。",
            ["An alternate key to activate aim assist."] = "エイムアシストを有効にするもう一つのキーです。",
            ["How mouse movements are sent. Try different options if aim assist isn't working."] = "マウス移動の出力方法です。動作しない場合は別の方式を試してください。",
            ["The curve style used when moving to a target. Affects how natural the movement looks."] = "ターゲットへ移動するときの軌道です。照準移動の自然さに影響します。",
            ["How targets are prioritized. Center screen is best for most games."] = "ターゲットを選ぶ基準です。多くのゲームでは画面中央が適しています。",
            ["Where to aim on the detected target box. Center is usually best."] = "検出枠のどこを狙うかを指定します。通常は中央がおすすめです。",
            ["How fast the aim moves. Lower = faster and snappier, higher = slower and smoother."] = "照準の移動速度です。値を小さくすると速く、大きくするとゆっくり滑らかになります。",
            ["Adds random small movements to make aim look more human-like."] = "小さなランダム移動を加え、照準に揺らぎを付けます。",
            ["Enable the Y Offset (%) slider to adjust aim vertically by percentage."] = "有効にすると、Yオフセットをターゲット枠に対する割合で調整できます。",
            ["Enable the X Offset (%) slider to adjust aim horizontally by percentage."] = "有効にすると、Xオフセットをターゲット枠に対する割合で調整できます。",
            ["Move aim point up (negative) or down (positive) in pixels."] = "照準位置をピクセル単位で上下に移動します。マイナスで上、プラスで下です。",
            ["Move aim point up or down as a percentage of the target box height."] = "ターゲット枠の高さに対する割合で照準位置を上下します。",
            ["Move aim point left (negative) or right (positive) in pixels."] = "照準位置をピクセル単位で左右に移動します。マイナスで左、プラスで右です。",
            ["Move aim point left or right as a percentage of the target box width."] = "ターゲット枠の幅に対する割合で照準位置を左右します。",
            ["Predict where a moving target will be. Helps track fast-moving targets."] = "移動中のターゲットの位置を予測し、素早い対象を追いやすくします。",
            ["The algorithm used to predict target movement. Try different ones to see what works best."] = "ターゲットの移動予測に使う方式です。環境に合わせて選んでください。",
            ["How far ahead to predict target position. Higher = more prediction, may overshoot."] = "ターゲット位置を何秒先まで予測するかです。大きすぎると行き過ぎる場合があります。",
            ["How many frames ahead to predict. Higher = more prediction, may overshoot."] = "何フレーム先まで予測するかです。大きすぎると行き過ぎる場合があります。",
            ["Smooth out aim movements to reduce jitter and make tracking steadier."] = "照準移動を平滑化し、揺れを抑えて追従を安定させます。",
            ["How much smoothing to apply. Lower = smoother but slower, higher = faster but jittery."] = "平滑化の強さです。小さくすると滑らかに、大きくすると速く反応しますが揺れやすくなります。",
            ["Automatically click when a target is detected in your crosshair area."] = "照準付近にターゲットを検出したとき、自動でクリックします。",
            ["Only trigger when cursor is directly on target. More accurate but may miss some shots."] = "カーソルがターゲット上にあるときだけ射撃します。精度が上がる一方、反応しない場合があります。",
            ["Hold down fire instead of single clicks. Good for automatic weapons."] = "単発クリックではなく射撃ボタンを押し続けます。連射武器向けです。",
            ["Wait time before firing after detecting a target. Helps avoid accidental shots."] = "ターゲット検出から射撃までの待ち時間です。誤射を抑えるのに役立ちます。",
            ["Show a circle on screen indicating the detection area."] = "検出範囲を示す円を画面に表示します。",
            ["Change FOV size when holding a key. Useful for scoping in."] = "キーを押している間、FOVの大きさを切り替えます。スコープ使用時に便利です。",
            ["Adjust FOV position for third-person camera games."] = "三人称視点のゲームに合わせてFOVの位置を調整します。",
            ["The key to hold for switching to the dynamic FOV size."] = "動的FOVのサイズに切り替える間、押し続けるキーです。",
            ["Shape of the FOV overlay. Circle is most common."] = "FOV表示の形状です。通常は円を使用します。",
            ["Size of the detection area. Smaller = more precise, larger = wider coverage."] = "検出範囲の大きさです。小さいほど精密に、大きいほど広く検出します。",
            ["FOV size when holding the Dynamic FOV key. Usually smaller for scoped aim."] = "動的FOVキーを押している間の範囲です。スコープ時は小さめが一般的です。",
            ["Draw a box around detected targets on screen."] = "検出したターゲットの周囲に枠を表示します。",
            ["Display how confident the AI is about each detection (0-100%)."] = "各検出に対するAIの信頼度を表示します (0～100%)。",
            ["Draw lines from screen edge to detected targets."] = "画面の端から検出したターゲットまでの線を表示します。",
            ["Where tracer lines start from on the screen."] = "追跡線を画面のどこから表示するかを指定します。",
            ["Text size for the confidence percentage display."] = "信頼度の割合表示に使う文字サイズです。",
            ["How rounded the detection box corners are. 0 = sharp corners."] = "検出枠の角の丸みです。0にすると角が直角になります。",
            ["How thick the detection box outline is."] = "検出枠の線の太さです。",
            ["How see-through the detection box is. 0 = invisible, 1 = solid."] = "検出枠の透明度です。0で透明、1で不透明になります。",
            ["Resolution the AI uses for detection. Smaller = faster but less accurate."] = "AIが検出に使う解像度です。小さいほど高速ですが精度が下がる場合があります。",
            ["Which type of target to aim at. Best Confidence picks the most certain detection."] = "狙う対象の種類です。「信頼度が最も高い」を選ぶと最も確実な検出対象を狙います。",
            ["How sure the AI must be before targeting. Higher = fewer false detections but may miss targets."] = "ターゲットとして扱うために必要なAI信頼度です。高いほど誤検出を抑えますが、見逃しが増える場合があります。",
            ["Allow switching between AI models using a hotkey."] = "キー操作でAIモデルを切り替えられるようにします。",
            ["Press this key to cycle through available AI models."] = "このキーを押すと、利用可能なAIモデルを順番に切り替えます。",
            ["Press this key to immediately stop all aim assist functions."] = "このキーを押すと、エイムアシスト機能をすぐに停止します。",
            ["Save screenshots of detections for training new AI models."] = "新しいAIモデルの学習用に、検出画像を保存します。",
            ["Automatically label collected screenshots with detection data."] = "収集した画像に検出データを自動でラベル付けします。",
            ["Show a visual effect on the UI when moving your mouse."] = "マウスを動かしたときに画面上のエフェクトを表示します。",
            ["Keep this window above all other windows."] = "このウィンドウを常に最前面に表示します。",
            ["Show extra information useful for troubleshooting problems."] = "問題の調査に役立つ追加情報を表示します。",
            ["Save your current settings to a file you can load later."] = "現在の設定を、後で読み込めるファイルに保存します。",
            ["How the screen is captured. DirectX is faster, GDI+ works on more systems."] = "画面のキャプチャ方式です。DirectXは高速で、GDI+はより多くの環境で動作します。",
            ["Hide the overlay from screen recordings and streams."] = "画面録画や配信にオーバーレイを映さないようにします。",
            ["Update the list of available monitors."] = "使用できるモニターの一覧を更新します。",
            ["The minimum confidence you have set for Aimmy may be too low can cause false positives."] = "AIの最小信頼度が低すぎるため、誤検出が発生する可能性があります。",
            ["The minimum confidence you have set for Aimmy to be too high and may be unable to detect players."] = "AIの最小信頼度が高すぎるため、プレイヤーを検出できない可能性があります。",
            ["The Mouse Sensitivity you have set can cause Aimmy to be unable to aim, please decrease if you suffer from this problem"] = "マウス感度が高すぎるため、照準が動かない場合があります。問題が起きる場合は感度を下げてください。",
            ["The Mouse Sensitivity you have set can cause Aimmy to be unstable to aim, please increase if you suffer from this problem"] = "マウス感度が低すぎるため、照準が不安定になる場合があります。問題が起きる場合は感度を上げてください。",
            ["Please load a model first"] = "先にモデルを読み込んでください。",
            ["Display change detected. DirectX resources will be reinitialized."] = "画面の変更を検出しました。DirectXリソースを再初期化します。",
            ["No current display available. DisplayManager may not be initialized."] = "使用できる画面がありません。画面管理機能が初期化されていない可能性があります。",
            ["No suitable display output found for DirectX capture."] = "DirectXキャプチャに適した画面出力が見つかりません。",
            ["DirectX Desktop Duplication initialized successfully."] = "DirectXデスクトップ複製を初期化しました。",
            ["DirectX Desktop Duplication not supported on this system. Switched to GDI+ capture."] = "この環境ではDirectXデスクトップ複製を使用できないため、GDI+キャプチャに切り替えました。",
            ["No visible region to copy from DirectX capture."] = "DirectXキャプチャからコピーできる表示領域がありません。",
            ["Config has been saved to bin/configs."] = "設定をbin/configsに保存しました。",
            ["Failed to get latest release information from Github."] = "GitHubから最新リリース情報を取得できませんでした。",
            ["You are up to date."] = "最新バージョンを使用しています。",
            ["An error occurred. Run as admin and try again."] = "エラーが発生しました。管理者として実行して、もう一度お試しください。",
            ["Memory Integrity is enabled, please disable it to use Logitech Driver."] = "メモリ整合性が有効です。Logitechドライバーを使用するには無効にしてください。",
            ["Image size changing to {0}x{0}"] = "画像サイズを{0}x{0}に変更しています。",
            ["Successfully changed image size to {0}x{0}"] = "画像サイズを{0}x{0}に変更しました。",
            ["Image size set to {0}x{0} (no model loaded)"] = "モデル未読み込みのため、画像サイズを{0}x{0}に設定しました。",
            ["Display list refreshed successfully."] = "モニター一覧を更新しました。",
            ["AI focus switched to Display {0} ({1}x{2})"] = "AIの対象画面をディスプレイ{0} ({1}x{2})に切り替えました。",
            ["[Emergency Stop Keybind] Disabled all AI features."] = "[緊急停止キー] すべてのAI機能を停止しました。",
            ["The display list has been refreshed."] = "モニター一覧を更新しました。",
            ["Razer Synapse downloaded. Please confirm the UAC prompt to install."] = "Razer Synapseをダウンロードしました。UACの確認画面でインストールを許可してください。",
            ["No Razer device detected. This method is unusable."] = "Razerデバイスが見つかりません。この方式は使用できません。",
            ["Error: Only PNG/JPG/JPEG images are supported"] = "エラー: 対応している画像形式はPNG/JPG/JPEGです。",
            ["rzctl.dll is incompatible. Attempting release version..."] = "rzctl.dllに互換性がありません。リリース版を試しています...",
            ["rzctl.dll replaced with release version. Please retry loading."] = "rzctl.dllをリリース版に置き換えました。もう一度読み込んでください。",
            ["Failed to download Razer Synapse installer."] = "Razer Synapseインストーラーをダウンロードできませんでした。",
            ["Error occurred while downloading Synapse."] = "Synapseのダウンロード中にエラーが発生しました。",
            ["rzctl.dll is missing, attempting to download rzctl.dll."] = "rzctl.dllが見つかりません。ダウンロードしています。",
            ["Failed to download rzctl.dll from the given URL."] = "指定されたURLからrzctl.dllをダウンロードできませんでした。",
            ["rzctl.dll has downloaded successfully, please re-select Razer Synapse to load the DLL."] = "rzctl.dllをダウンロードしました。DLLを読み込むため、Razer Synapseを選び直してください。",
            ["Error downloading rzctl.dll."] = "rzctl.dllのダウンロード中にエラーが発生しました。",
            ["Attempting to download LG Hub."] = "LG Hubをダウンロードしています。",
            ["LG Hub has downloaded, attempting to verify legitimacy of the file."] = "LG Hubをダウンロードしました。ファイルの安全性を確認しています。",
            ["File is verified, attempting to launch LG Hub installer."] = "ファイルの安全性を確認しました。LG Hubインストーラーを起動しています。",
            ["When LG Hub is installed, please make sure \"Automatic Updates\" is disabled for long term usage."] = "LG Hubをインストールしたら、長期利用のため「自動更新」を無効にしてください。",
            ["File is improper, please try a different host."] = "ファイルが正しくありません。別の配布元をお試しください。",
            ["A new version is available"] = "新しいバージョンが利用可能です",
            ["You are running a newer version"] = "新しいバージョンを使用しています"
        };

    public static string Translate(string? text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return text ?? string.Empty;
        }

        if (Translations.TryGetValue(text, out var translation))
        {
            return translation;
        }

        if (text.StartsWith("Successfully changed image size to ", StringComparison.Ordinal))
        {
            return "画像サイズを" + text["Successfully changed image size to ".Length..] + "に変更しました。";
        }

        if (text.StartsWith("Image size changing to ", StringComparison.Ordinal))
        {
            return "画像サイズを" + text["Image size changing to ".Length..] + "に変更しています。";
        }

        if (text.StartsWith("Image size set to ", StringComparison.Ordinal))
        {
            var size = text["Image size set to ".Length..].Replace(" (no model loaded)", string.Empty, StringComparison.Ordinal);
            return "モデル未読み込みのため、画像サイズを" + size + "に設定しました。";
        }

        if (text.StartsWith("AI focus switched to Display ", StringComparison.Ordinal))
        {
            return "AIの対象画面をディスプレイ" + text["AI focus switched to Display ".Length..] + "に切り替えました。";
        }

        if (text.StartsWith("Duplicate model renamed: ", StringComparison.Ordinal))
        {
            return "重複したモデル名を変更しました: " + text["Duplicate model renamed: ".Length..];
        }

        if (text.StartsWith("Duplicate config renamed: ", StringComparison.Ordinal))
        {
            return "重複した設定名を変更しました: " + text["Duplicate config renamed: ".Length..];
        }

        if (text.StartsWith("Model moved: ", StringComparison.Ordinal))
        {
            return "モデルを移動しました: " + text["Model moved: ".Length..];
        }

        if (text.StartsWith("Config moved: ", StringComparison.Ordinal))
        {
            return "設定ファイルを移動しました: " + text["Config moved: ".Length..];
        }

        if (text.StartsWith("Failed to load store: ", StringComparison.Ordinal))
        {
            return "ストアの読み込みに失敗しました: " + text["Failed to load store: ".Length..];
        }

        if (text.StartsWith("A new version is available: ", StringComparison.Ordinal))
        {
            return "新しいバージョンが利用可能です: " + text["A new version is available: ".Length..];
        }

        if (text.StartsWith("You are running a newer version (", StringComparison.Ordinal))
        {
            return "最新リリースより新しいバージョンを使用しています: " + text["You are running a newer version (".Length..];
        }

        if (text.StartsWith("Error occured: ", StringComparison.Ordinal))
        {
            return "エラーが発生しました: " + text["Error occured: ".Length..];
        }

        if (text.StartsWith("Error occurred: ", StringComparison.Ordinal))
        {
            return "エラーが発生しました: " + text["Error occurred: ".Length..];
        }

        if (text.StartsWith("Directory not found: ", StringComparison.Ordinal))
        {
            return "フォルダーが見つかりません: " + text["Directory not found: ".Length..];
        }

        if (text.StartsWith("Failed to open folder: ", StringComparison.Ordinal))
        {
            return "フォルダーを開けませんでした: " + text["Failed to open folder: ".Length..];
        }

        if (text.StartsWith("Error moving model: ", StringComparison.Ordinal))
        {
            return "モデルの移動中にエラーが発生しました: " + text["Error moving model: ".Length..];
        }

        if (text.StartsWith("Error moving config: ", StringComparison.Ordinal))
        {
            return "設定ファイルの移動中にエラーが発生しました: " + text["Error moving config: ".Length..];
        }

        if (text.StartsWith("Error changing image size: ", StringComparison.Ordinal))
        {
            return "画像サイズの変更中にエラーが発生しました: " + text["Error changing image size: ".Length..];
        }

        if (text.StartsWith("Error refreshing displays: ", StringComparison.Ordinal))
        {
            return "モニター一覧の更新中にエラーが発生しました: " + text["Error refreshing displays: ".Length..];
        }

        if (text.StartsWith("Error loading the model: ", StringComparison.Ordinal))
        {
            return "モデルの読み込み中にエラーが発生しました: " + text["Error loading the model: ".Length..];
        }

        if (text.StartsWith("Error starting the model via DirectML: ", StringComparison.Ordinal))
        {
            return "DirectMLでモデルを起動できませんでした: " + text["Error starting the model via DirectML: ".Length..] + "。CPUでの起動を試みます。性能が低下する場合があります。";
        }

        if (text.StartsWith("Error starting the model via CPU: ", StringComparison.Ordinal))
        {
            return "CPUでモデルを起動できませんでした: " + text["Error starting the model via CPU: ".Length..] + "。エイムアシストを使用できません。";
        }

        if (text.StartsWith("DirectX capture error: ", StringComparison.Ordinal))
        {
            return "DirectXキャプチャエラー: " + text["DirectX capture error: ".Length..];
        }

        if (text.StartsWith("GDI+ screen capture failed: ", StringComparison.Ordinal))
        {
            return "GDI+画面キャプチャに失敗しました: " + text["GDI+ screen capture failed: ".Length..];
        }

        if (text.StartsWith("DXGI Error: ", StringComparison.Ordinal))
        {
            return "DXGIエラー: " + text["DXGI Error: ".Length..];
        }

        if (text.StartsWith("Failed to initialize DirectX Desktop Duplication: ", StringComparison.Ordinal))
        {
            return "DirectXデスクトップ複製の初期化に失敗しました: " + text["Failed to initialize DirectX Desktop Duplication: ".Length..];
        }

        if (text.StartsWith("DirectX Desktop Duplication not supported on this system: ", StringComparison.Ordinal))
        {
            return "この環境ではDirectXデスクトップ複製を使用できません: " + text["DirectX Desktop Duplication not supported on this system: ".Length..];
        }

        if (text.StartsWith("Failed to create D3D11 device: ", StringComparison.Ordinal))
        {
            return "D3D11デバイスの作成に失敗しました: " + text["Failed to create D3D11 device: ".Length..];
        }

        if (text.StartsWith("Failed to create directory ", StringComparison.Ordinal))
        {
            return "フォルダーを作成できませんでした: " + text["Failed to create directory ".Length..];
        }

        if (text.StartsWith("Failed to download ", StringComparison.Ordinal))
        {
            return "ダウンロードに失敗しました: " + text["Failed to download ".Length..];
        }

        return text;
    }
}
