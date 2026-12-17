# PadBridge3 引き継ぎメモ

この文書は、別のAIが `C:\Users\yuu\OneDrive\Desktop\PadBridge2\PadBridge3` の作業を引き継ぐための概要です。記載は会話と現在のファイル構成をもとにしています。動作確認していない内容は断定せず、変更前に必ず現行ソースを確認してください。

## プロジェクト概要

PadBridgeは、キーボード・マウス入力を仮想Xbox 360コントローラー入力に変換するWindowsアプリです。ユーザーはオフラインゲーム向けと説明しています。マウス由来入力と右スティック入力が同時にゲームへ届くのを避けるため、入力フックとマウスフィルタードライバーを併用する設計です。

リポジトリはGit管理されていないフォルダです。作業開始時に対象ファイルの内容と実行ファイルの更新時刻を確認し、無関係な変更や生成物を消さないでください。

## 主な構成

- `src\PadBridge.App`: WPF UI、プリセット・設定画面、変換の開始停止、接続状態管理。
- `src\PadBridge.Core`: 入力キャプチャ、マッピング、変換ループ、Aim/Trigger共有メモリ連携、仮想パッド、ドライバー制御。
- `src\Aimmy.Integration`: Aimmy 2.5.0をPadBridgeのタブとして統合。ライセンス条件を維持すること。
- `driver\PadBridge.MouseFilter`: KMDFマウスフィルタードライバーのソースとテスト用スクリプト。
- `.driver-samples`: ドライバー開発用サンプル類。
- `PadBridge-build\PadBridge.App.exe`: 固定されたリリース発行先。
- `PadBridge-build-AimAssist`, `publish`, `bin`: 旧・開発用出力が残ることがある。最新実行ファイルと決めつけず、更新日時・ビルド手順を確認する。

主要な実装箇所:

- `src\PadBridge.Core\Engine\ConverterEngine.cs`: 入力フレームをレイヤー・マッピングに従って合成し、仮想パッドへ送る中心。
- `src\PadBridge.Core\Input\LowLevelInputCapture.cs`: Windows低レベルキーボード／マウスフック、入力消費、UIフォーカス時のパススルー。
- `src\PadBridge.Core\Conversion\MouseToStickConverter.cs`: マウス移動を右スティックへ変換。
- `src\PadBridge.Core\VirtualPad\VigemXbox360Gamepad.cs`: ViGEmBusを介した仮想Xbox 360パッド。
- `src\PadBridge.Core\Input\AimBridge.cs`: `Local\vnesp_aim`共有メモリの読み取り。
- `src\PadBridge.Core\Installation\PadBridgeDriverInstaller.cs`: 同梱フィルタードライバーの導入・列挙・削除。
- `src\PadBridge.App\MainWindow.xaml` と `MainWindow.xaml.cs`: UIとアプリ全体の接続。
- `driver\PadBridge.MouseFilter\PadBridgeProtocol.h`: アプリとドライバー間のIOCTL、モード、パケット、状態のプロトコル定義。

## 入力・出力の流れ

1. `LowLevelInputCapture`がキーボードとマウスボタンを取得し、ゲームフォーカスや変換状態に応じて割当済み入力を消費またはパススルーします。
2. 現在のレイヤー設定でマウス移動が右スティックに割り当てられている場合、フィルタードライバーからのマウス移動パケットを使用できます。ドライバーの移動キャプチャが使えない場合のフック側経路もあります。
3. `ConverterEngine`が既定1000Hzのループで、マウス、キー、マクロ、外部Aim入力などをまとめ、仮想Xboxパッドのレポートを送信します。
4. ViGEmBusが仮想コントローラーを提供します。必要な依存ドライバーであり、マウスフィルターとは別物です。

フィルタードライバーのプロトコルは `driver\PadBridge.MouseFilter\PadBridgeProtocol.h` が基準です。Passthrough、Capture、CaptureMotionのモードがあり、ユーザーモード側はHeartbeatを送ります。ドライバーはHeartbeatが一定時間途絶えるとPassthroughへ戻るフェイルセーフを持ちます。プロトコルを変更するときはドライバー側と `PadBridge.Core` 側の両方を更新してください。

## ビルド・起動

前提: Windows 10/11 x64、.NET 8 SDK、ViGEmBus。アプリは通常、管理者権限なしで起動します。

```powershell
Set-Location 'C:\Users\yuu\OneDrive\Desktop\PadBridge2\PadBridge3'
.\build.cmd
.\PadBridge-build\PadBridge.App.exe
```

`build.cmd` は `dotnet publish` のRelease / `win-x64` / framework-dependent出力を `PadBridge-build` に固定します。ビルド時に `Supercluster.KDTree` の `NU1701` 警告が出ることがあります。新規の警告・エラーと区別して報告してください。

## 設定・機能の注意

- プロファイルは `%AppData%\PadBridge\profile.json`、プリセット一覧は `%AppData%\PadBridge\presets.json` に保存されます。編集した設定を確認するときは、UI値だけでなく保存先と選択中プロファイルを確認してください。
- レイヤーごとに入力割当やマウス→右スティック設定を持ちます。設定変更は、変換中の現在レイヤーと編集対象レイヤーが一致しているか確認してください。
- Aimmy統合は独立タブです。Aimmyの出力先には従来のマウス移動とPadBridge右スティックがあり、二重出力に注意します。
- `AimBridge` は外部アプリvnespの `Local\vnesp_aim` を読みます。共有メモリのサイズ・オフセットを変える場合はvnesp側の書き込みレイアウトと必ず同期させます。
- Trigger連携は別の共有メモリ `Local\vnesp_trig` です。Aim連携と混同しないでください。
- 診断ログは `ConverterEngine` 側にあり、入力・Aim補助・最終スティック等の列を持ちます。原因調査では最新ログとアプリのビルド日時を確認してください。
- Aimmyのライセンスは同梱文書を参照してください。README記載のPolyForm Noncommercial License条件を変えたり、商用利用可能と説明したりしないでください。

## マウスフィルタードライバーとユーザー要望

ユーザーは現在のPadBridgeマウスフィルタードライバーがテストモードでしか動かないと報告し、テストモードを使わずに済む正規の代替ドライバー／導入方法を探しています。テストモードを有効化する提案はしないでください。`driver`内には `enable-testsigning.ps1` 等のテスト用スクリプトがありますが、存在することはユーザーが使用を許可したことを意味しません。

脆弱性のある第三者ドライバーを探して署名制限を回避する、脆弱なドライバーを悪用する、またはWindowsの署名・セキュリティ機能を迂回する手順は案内しないでください。調査や提案は、署名済みで保守されている製品、正規のMicrosoft/ベンダー署名手続き、要件に合うかを安全に評価できる選択肢に限定します。HidHide等のデバイス非表示製品は、PadBridgeには入力を渡したままゲームだけに隠せるかを実機要件として検証してください。単なるデバイス非表示と、フィルターによる入力の捕捉・消費は同じ機能ではありません。

ユーザーは、変換開始中だけマウス移動をゲームから遮断し、停止・クラッシュ時にはパススルーに戻る設計を重視しています。ドライバー変更案は常に安全な復帰、マウス以外の入力を巻き込まないこと、物理的な復旧手段を確認してください。

## 引き継ぎ時の作業方針

- ユーザーは実装を依頼した場合、説明だけで終わらず、既存設計を調べて小さく変更し、関連するビルドで確認することを期待します。
- 既存の要求範囲を守り、指定されていないUI・設定・ドライバー挙動を一緒に変えないでください。
- 変更前に関連関数と呼び出し元を読んでください。特に共有メモリやドライバープロトコルでは、片側だけの変更を避けます。
- テスト未実施・実機未確認は明確に区別し、ビルド成功を実機動作確認と表現しないでください。
- ユーザーは日本語で、直接的で短めの説明を好みます。完了報告には変更箇所、ビルド結果、重要な制約を含めてください。
