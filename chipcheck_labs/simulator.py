"""Hidden, deterministic synthetic DUT. Levels are equivalent codes, not DC voltages."""
import numpy as np

PINS = tuple(f"D{i}" for i in range(2, 14) if i != 10) + tuple(f"A{i}" for i in range(2, 8))
PROFILES = ("Ellipsoid", "Disconnected", "Nonlinear interaction", "Narrow diagonal", "Irregular", "Healthy")


class SyntheticChip:
    def __init__(self, profile, axes, seed):
        if profile not in PROFILES or len(set(axes)) != 3 or not set(axes) <= set(PINS):
            raise ValueError("Choose a profile and three distinct input pins.")
        self._profile = profile
        self._indices = [PINS.index(pin) for pin in axes]
        self._other = [i for i in range(len(PINS)) if i not in self._indices]
        rng = np.random.default_rng(seed)
        self._offset = rng.uniform(-0.055, 0.055, 3)
        self._weights = rng.uniform(-0.1, 0.1, (14, 3))

    def failure(self, configs):
        """Return binary verdicts for complete vectors, with columns in PINS order."""
        configs = np.asarray(configs, dtype=float)
        if configs.ndim != 2 or configs.shape[1] != 17 or not np.isfinite(configs).all():
            raise ValueError("Provide finite vectors with 17 inputs.")
        if np.any((configs < 0) | (configs > 3.3)):
            raise ValueError("Input levels must be within 0–3.3 V equivalent.")
        norm = np.rint(configs / 3.3 * 255) / 255
        x, y, z = (norm[:, self._indices] - self._offset
                   - (norm[:, self._other] - 0.5) @ self._weights).T
        if self._profile == "Ellipsoid":
            return ((x-.49)/.31)**2 + ((y-.52)/.23)**2 + ((z-.50)/.27)**2 <= 1
        if self._profile == "Disconnected":
            return (((x-.29)**2 + (y-.36)**2 + (z-.40)**2 <= .19**2)
                    | ((x-.72)**2 + (y-.66)**2 + (z-.60)**2 <= .20**2))
        if self._profile == "Nonlinear interaction":
            return (np.abs(z - (.46 + .23*np.sin(5*x + 3*y))) < .095) & ((x-.5)**2+(y-.5)**2 < .16)
        if self._profile == "Narrow diagonal":
            return ((x-y)**2 + (x-z)**2 < .083**2) & (x > .15) & (x < .85)
        if self._profile == "Irregular":
            return ((x-.5)**2 + (y-.5)**2 + (z-.5)**2 < .32**2
                    * (1 + .38*np.sin(17*x)*np.cos(13*y)*np.sin(15*z))) & (x+y+z > 1.14)
        return np.zeros(len(configs), dtype=bool)

    def slice_oracle(self, anchors):
        fixed = np.array([0.0 if i in self._indices else anchors[p] for i, p in enumerate(PINS)])
        def observe(points):
            configs = np.tile(fixed, (len(points), 1))
            configs[:, self._indices] = np.asarray(points) * 3.3
            return self.failure(configs)
        return observe
