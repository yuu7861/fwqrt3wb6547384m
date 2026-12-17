using System.Text.Json;

namespace PadBridge.Core.Mapping;

public sealed class ProfilePreset
{
    public string Id { get; set; } = Guid.NewGuid().ToString("N");
    public string Name { get; set; } = "Default";
    public string Description { get; set; } = string.Empty;
    public MappingProfile Profile { get; set; } = MappingProfile.CreateDefault();
}

public sealed class ProfilePresetCatalog
{
    public string ActivePresetId { get; set; } = string.Empty;
    public List<ProfilePreset> Presets { get; set; } = new();
}

public static class ProfilePresetCatalogStore
{
    public static ProfilePresetCatalog LoadOrMigrate(string catalogPath, string legacyProfilePath)
    {
        ProfilePresetCatalog? catalog = null;
        if (File.Exists(catalogPath))
        {
            var json = File.ReadAllText(catalogPath);
            catalog = JsonSerializer.Deserialize(json, MappingJsonContext.Default.ProfilePresetCatalog);
        }

        catalog ??= new ProfilePresetCatalog();
        catalog.Presets ??= new List<ProfilePreset>();
        catalog.Presets = catalog.Presets
            .Where(preset => preset is not null && preset.Profile is not null)
            .ToList();

        if (catalog.Presets.Count == 0)
        {
            var profile = File.Exists(legacyProfilePath)
                ? MappingProfile.LoadOrCreate(legacyProfilePath)
                : MappingProfile.CreateDefault();
            profile.Name = string.IsNullOrWhiteSpace(profile.Name) ? "Default" : profile.Name.Trim();
            catalog.Presets.Add(new ProfilePreset
            {
                Name = profile.Name,
                Profile = profile
            });
            catalog.ActivePresetId = catalog.Presets[0].Id;
            Save(catalogPath, catalog);
            return catalog;
        }

        var usedIds = new HashSet<string>(StringComparer.Ordinal);
        var usedNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var preset in catalog.Presets)
        {
            if (string.IsNullOrWhiteSpace(preset.Id) || !usedIds.Add(preset.Id))
            {
                preset.Id = Guid.NewGuid().ToString("N");
                usedIds.Add(preset.Id);
            }

            var baseName = string.IsNullOrWhiteSpace(preset.Name)
                ? "Configuration"
                : preset.Name.Trim();
            var uniqueName = baseName;
            var suffix = 2;
            while (!usedNames.Add(uniqueName))
            {
                uniqueName = $"{baseName} ({suffix++})";
            }

            preset.Name = uniqueName;
            preset.Profile.Normalize();
            preset.Profile.Name = preset.Name;
        }

        if (!catalog.Presets.Any(preset => preset.Id == catalog.ActivePresetId))
        {
            catalog.ActivePresetId = catalog.Presets[0].Id;
        }

        return catalog;
    }

    public static void Save(string path, ProfilePresetCatalog catalog)
    {
        var directory = Path.GetDirectoryName(path)
            ?? throw new InvalidOperationException("Preset catalog path must include a directory.");
        Directory.CreateDirectory(directory);
        var temporaryPath = path + ".tmp";
        var json = JsonSerializer.Serialize(catalog, MappingJsonContext.Default.ProfilePresetCatalog);
        File.WriteAllText(temporaryPath, json);
        File.Move(temporaryPath, path, overwrite: true);
    }
}
