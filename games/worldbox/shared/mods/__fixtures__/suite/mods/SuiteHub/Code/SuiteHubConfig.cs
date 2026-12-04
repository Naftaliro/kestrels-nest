using System;
namespace SuiteHub
{
    [Serializable]
    public class SuiteHubConfig
    {
        public bool AutoUpdateMods = false; // The old in-game updater
        public bool ShowWarTicker = true; // A live war ticker at the top of the screen
        public static SuiteHubConfig Load(string dir) { var p = SuiteData.ReadPath(dir, "suitehub_config.json"); return new SuiteHubConfig(); }
    }
}
