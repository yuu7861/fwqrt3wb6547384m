# dz2 external ESP / aimbot

Deadzone Rogue 2 (UE5.6 / Oak) 外部オーバーレイ。

## ビルド
1. Visual Studio 2022 (C++ ワークロード) と CMake を導入
2. C:\DZ2\build.bat を実行
3. 成果物: C:\DZ2\build\Release\dz2.exe

## 使い方
1. ゲームをボーダーレスウィンドウで起動し、ワールドに入る
2. dz2.exe を管理者権限で実行
3. 設定ウィンドウで調整

## ホットキー
F7 = ESP トグル / F8 = エイム トグル / F10 = 自分無敵 / F9 = 終了

## ログ
%TEMP%\dz2_esp.log

## 未確定オフセット
- UPlayer::PlayerController (0x30 を実行時自己検証)