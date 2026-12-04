using System;
using UnityEngine;
namespace CoreScale
{
    public enum DetailLevel { Full, Trimmed = 2, Minimal }

    [Serializable]
    public class CoreScaleConfig
    {
        public bool TurboMode = false; // Always the most-trimmed detail tier
        public float AutoTargetFps = 30f; // Frame rate to hold (range 15 to 60)
        public int WildSpeciesHardCap = 2000; // Most wild units one species may have (range 100 to 100000)

        // Camera
        public bool SmoothCamera = true; // Keeps the camera smooth while zooming
        public KeyCode HudKey = KeyCode.F8; // Shows the performance HUD
        public DetailLevel Detail = DetailLevel.Trimmed; // How much detail to draw
        public string Theme = "Dark"; // "Dark", "Light"
        public Dictionary<string, int> SpeciesCaps = new Dictionary<string, int>();

        public static CoreScaleConfig Load(string dir) { var p = SuiteData.ReadPath(dir, "corescale_config.json"); return new CoreScaleConfig(); }
    }
}
