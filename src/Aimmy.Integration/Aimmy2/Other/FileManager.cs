using Aimmy2.AILogic;
using Aimmy2.Class;
using Aimmy2.Other;
using Class;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using Visuality;

namespace Other
{
    internal class FileManager
    {
        private static readonly string ModelsDirectory = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "bin", "models");
        private static readonly string ConfigsDirectory = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "bin", "configs");

        public FileSystemWatcher? ModelFileWatcher;
        public FileSystemWatcher? ConfigFileWatcher;

        private ListBox ModelListBox;
        private Label SelectedModelNotifier;

        private ListBox ConfigListBox;
        private Label SelectedConfigNotifier;

        public bool InQuittingState = false;

        //private DetectedPlayerWindow DetectedPlayerOverlay;
        //private FOV FOVWindow;

        public static AIManager? AIManager;

        public FileManager(ListBox modelListBox, Label selectedModelNotifier, ListBox configListBox, Label selectedConfigNotifier)
        {
            ModelListBox = modelListBox;
            SelectedModelNotifier = selectedModelNotifier;

            ConfigListBox = configListBox;
            SelectedConfigNotifier = selectedConfigNotifier;

            ModelListBox.SelectionChanged += ModelListBox_SelectionChanged;
            ConfigListBox.SelectionChanged += ConfigListBox_SelectionChanged;

            CheckForRequiredFolders();
            InitializeFileWatchers();
            RefreshLocalFiles();
        }

        private void CheckForRequiredFolders()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string[][] dirs =
            [
                ["bin", "models"],
                ["bin", "images"],
                ["bin", "labels"],
                ["bin", "configs"]
            ];

            try
            {
                foreach (string[] dir in dirs)
                {
                    string fullPath = Path.Combine([baseDir, .. dir]);
                    if (!Directory.Exists(fullPath))
                    {
                        Directory.CreateDirectory(fullPath);
                    }
                }
            }
            catch (Exception ex)
            {
                throw new IOException($"Could not create an Aimmy data directory: {ex.Message}", ex);
            }
        }

        public static bool CurrentlyLoadingModel = false;

        private async void ModelListBox_SelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (ModelListBox.SelectedItem == null) return;

            string selectedModel = ModelListBox.SelectedItem.ToString()!;

            string modelPath = Path.Combine(ModelsDirectory, selectedModel);

            // Check if the model is already selected or currently loading
            if (Dictionary.lastLoadedModel == selectedModel || CurrentlyLoadingModel) return;

            CurrentlyLoadingModel = true;
            var toggleKeys = new[] { "Aim Assist", "Constant AI Tracking", "Auto Trigger", "Show Detected Player", "Show AI Confidence", "Show Tracers" };
            var originalToggleStates = toggleKeys.ToDictionary(key => key, key => Dictionary.toggleState[key]);
            try
            {
                foreach (var key in toggleKeys)
                {
                    Dictionary.toggleState[key] = false;
                }

                SelectedModelNotifier.Content = "モデルを読み込み中: " + selectedModel;

                await Task.Delay(150);

                AIManager?.Dispose();
                AIManager = new AIManager(modelPath);
                Dictionary.lastLoadedModel = selectedModel;
                SelectedModelNotifier.Content = "読み込み済みモデル: " + selectedModel;
                LogManager.Log(LogManager.LogLevel.Info, "Loaded Model: " + selectedModel, true, 2000);
            }
            catch (Exception ex)
            {
                SelectedModelNotifier.Content = "モデルを読み込めませんでした: " + selectedModel;
                new NoticeBar($"モデルを読み込めませんでした: {ex.Message}", 10000, NoticeType.Error).Show();
                ModelListBox.SelectedItem = Dictionary.lastLoadedModel != "N/A" &&
                                            ModelListBox.Items.Contains(Dictionary.lastLoadedModel)
                    ? Dictionary.lastLoadedModel
                    : null;
            }
            finally
            {
                foreach (var keyValuePair in originalToggleStates)
                {
                    Dictionary.toggleState[keyValuePair.Key] = keyValuePair.Value;
                }

                CurrentlyLoadingModel = false;
            }
        }

        private void ConfigListBox_SelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (ConfigListBox.SelectedItem == null) return;
            string selectedConfig = ConfigListBox.SelectedItem.ToString()!;

            string configPath = Path.Combine(ConfigsDirectory, selectedConfig);

            SaveDictionary.LoadJSON(Dictionary.sliderSettings, configPath);
            PropertyChanger.PostNewConfig(configPath, true);

            SelectedConfigNotifier.Content = "Loaded Config: " + selectedConfig;
        }

        public void InitializeFileWatchers()
        {
            ModelFileWatcher = new FileSystemWatcher();
            ConfigFileWatcher = new FileSystemWatcher();

            InitializeWatcher(ref ModelFileWatcher, ModelsDirectory, "*.onnx");
            InitializeWatcher(ref ConfigFileWatcher, ConfigsDirectory, "*.cfg");
        }

        private void InitializeWatcher(ref FileSystemWatcher watcher, string path, string filter)
        {
            watcher.Path = path;
            watcher.Filter = filter;
            watcher.EnableRaisingEvents = true;

            if (filter == "*.onnx")
            {
                watcher.Changed += LoadModelsIntoListBox;
                watcher.Created += LoadModelsIntoListBox;
                watcher.Deleted += LoadModelsIntoListBox;
                watcher.Renamed += LoadModelsIntoListBox;
            }
            else if (filter == "*.cfg")
            {
                watcher.Changed += LoadConfigsIntoListBox;
                watcher.Created += LoadConfigsIntoListBox;
                watcher.Deleted += LoadConfigsIntoListBox;
                watcher.Renamed += LoadConfigsIntoListBox;
            }
        }

        public void RefreshLocalFiles()
        {
            if (InQuittingState)
            {
                return;
            }

            void Refresh()
            {
                var onnxFiles = Directory.GetFiles(ModelsDirectory, "*.onnx")
                    .OrderBy(Path.GetFileName, StringComparer.OrdinalIgnoreCase)
                    .ToArray();
                ModelListBox.Items.Clear();
                foreach (var filePath in onnxFiles)
                {
                    ModelListBox.Items.Add(Path.GetFileName(filePath));
                }

                if (onnxFiles.Any(file => string.Equals(Path.GetFileName(file), Dictionary.lastLoadedModel, StringComparison.OrdinalIgnoreCase)))
                {
                    ModelListBox.SelectedItem = Dictionary.lastLoadedModel;
                }

                var configFiles = Directory.GetFiles(ConfigsDirectory, "*.cfg")
                    .OrderBy(Path.GetFileName, StringComparer.OrdinalIgnoreCase)
                    .ToArray();
                ConfigListBox.Items.Clear();
                foreach (var filePath in configFiles)
                {
                    ConfigListBox.Items.Add(Path.GetFileName(filePath));
                }

                if (configFiles.Any(file => string.Equals(Path.GetFileName(file), Dictionary.lastLoadedConfig, StringComparison.OrdinalIgnoreCase)))
                {
                    ConfigListBox.SelectedItem = Dictionary.lastLoadedConfig;
                }

                SelectedModelNotifier.Content = onnxFiles.Length == 0
                    ? "モデル一覧: 0件 — bin\\models にONNXを追加してください"
                    : (Dictionary.lastLoadedModel == "N/A" || !onnxFiles.Any(file => string.Equals(Path.GetFileName(file), Dictionary.lastLoadedModel, StringComparison.OrdinalIgnoreCase))
                        ? $"モデル一覧: {onnxFiles.Length}件 — 未読み込み (一覧からモデルを選択)"
                        : $"モデル一覧: {onnxFiles.Length}件 — 読み込み済み: {Dictionary.lastLoadedModel}");
                SelectedConfigNotifier.Content = configFiles.Length == 0
                    ? "設定一覧: 0件 — bin\\configs にCFGを追加してください"
                    : $"設定一覧: {configFiles.Length}件 — 読み込み済み: {Dictionary.lastLoadedConfig}";
            }

            var dispatcher = Application.Current.Dispatcher;
            if (dispatcher.CheckAccess())
            {
                Refresh();
            }
            else
            {
                dispatcher.Invoke(Refresh);
            }
        }

        public string ImportModel(string sourcePath)
        {
            if (!string.Equals(Path.GetExtension(sourcePath), ".onnx", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidDataException("ONNX形式 (.onnx) のファイルを選択してください。");
            }

            Directory.CreateDirectory(ModelsDirectory);
            var fileName = Path.GetFileName(sourcePath);
            var destinationPath = Path.Combine(ModelsDirectory, fileName);
            var nameWithoutExtension = Path.GetFileNameWithoutExtension(fileName);
            var extension = Path.GetExtension(fileName);
            var duplicateIndex = 2;

            while (File.Exists(destinationPath))
            {
                destinationPath = Path.Combine(ModelsDirectory, $"{nameWithoutExtension} ({duplicateIndex++}){extension}");
            }

            File.Copy(sourcePath, destinationPath);
            return Path.GetFileName(destinationPath);
        }

        public void LoadModelsIntoListBox(object? sender, FileSystemEventArgs? e)
        {
            RefreshLocalFiles();
        }

        public void LoadConfigsIntoListBox(object? sender, FileSystemEventArgs? e)
        {
            RefreshLocalFiles();
        }

        public static async Task<HashSet<string>> RetrieveAndAddFiles(string repoLink, string localPath, HashSet<string> allFiles)
        {
            try
            {
                GithubManager githubManager = new();

                var files = await githubManager.FetchGithubFilesAsync(repoLink);

                foreach (var file in files)
                {
                    if (file == null) continue;

                    var localFilePath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, localPath, file);
                    if (!allFiles.Contains(file) && !File.Exists(localFilePath))
                    {
                        allFiles.Add(file);
                    }
                }

                githubManager.Dispose();

                return allFiles;
            }
            catch (Exception ex)
            {
                throw new Exception(ex.ToString());
            }
        }
    }
}