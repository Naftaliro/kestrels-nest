using System;
namespace LivingWorld
{
    [Serializable]
    public class LivingWorldConfig
    {
        // Climate
        public bool EnableClimate = true; // Climate eras come and go
        public float EraLengthYears = 80f; // Years an era lasts (range 10 to 500)
        public static LivingWorldConfig Load(string dir) { var p = SuiteData.ReadPath(dir, "livingworld_config.json"); return new LivingWorldConfig(); }
    }
}
