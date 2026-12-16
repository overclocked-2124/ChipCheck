"""Reconstruction operates on normalized coordinates and observed labels only."""
import numpy as np
from scipy.spatial import cKDTree
from scipy.stats import qmc
from sklearn.ensemble import ExtraTreesClassifier


def sobol(count, seed):
    return qmc.Sobol(3, scramble=True, seed=seed).random_base2(
        int(np.ceil(np.log2(count))))[:count]


def fit(points, labels, seed):
    return ExtraTreesClassifier(n_estimators=48, min_samples_leaf=2, max_features=3,
                                random_state=seed, n_jobs=1).fit(points, labels)


def predict(model, points):
    if len(model.classes_) == 1:
        # Absence of a competing class means disagreement cannot be estimated.
        return np.full(len(points), float(model.classes_[0])), np.full(len(points), np.nan)
    votes = np.array([tree.predict_proba(points)[:, 1] for tree in model.estimators_])
    return votes.mean(axis=0), votes.std(axis=0)


class Campaign:
    def __init__(self, seed, strategy):
        self.seed = seed
        self.strategy = strategy
        self.rng = np.random.default_rng(seed)
        self.initial = sobol(32, seed)
        self.x = np.empty((0, 3))
        self.y = np.empty(0, dtype=bool)
        self.model = None

    def advance(self, oracle, batch):
        if self.strategy == "Uniform random":
            points = self.rng.random((batch, 3))
        else:
            start = len(self.x)
            points = self.initial[start:start+batch]
            if len(points) < batch:
                candidates = np.unique(np.rint(self.rng.random((2048, 3))*255), axis=0) / 255
                chosen = list(points)
                if self.model is None:
                    uncertainty = np.zeros(len(candidates))
                else:
                    _, uncertainty = predict(self.model, candidates)
                    uncertainty = np.nan_to_num(uncertainty)
                reference = np.vstack((self.x, points))
                distances = (cKDTree(reference).query(candidates)[0] if len(reference)
                             else np.ones(len(candidates)))
                while len(chosen) < batch:
                    score = .65 * uncertainty + .35 * np.minimum(distances/.32, 1)
                    # Reserve every fourth trial for broad exploration.
                    if (start + len(chosen)) % 4 == 0:
                        score = distances.copy()
                    score[distances < 1e-10] = -np.inf
                    index = np.argmax(score)
                    chosen.append(candidates[index])
                    distances = np.minimum(distances, np.linalg.norm(candidates-candidates[index], axis=1))
                points = np.asarray(chosen)
        points = np.rint(points*255) / 255
        self.x = np.vstack((self.x, points))
        self.y = np.concatenate((self.y, oracle(points)))
        self.model = fit(self.x, self.y, self.seed)


def evaluate(model, oracle, seed, volume=3.3**3):
    points = sobol(8192, seed)
    truth = oracle(points)
    probability, _ = predict(model, points)
    pred = probability >= .5
    tp = np.count_nonzero(pred & truth)
    fp = np.count_nonzero(pred & ~truth)
    fn = np.count_nonzero(~pred & truth)
    tn = np.count_nonzero(~pred & ~truth)

    def ratio(numerator, denominator):
        return numerator / denominator if denominator else None

    recall = ratio(tp, tp+fn)
    specificity = ratio(tn, tn+fp)
    return {
        "IoU": ratio(tp, tp+fp+fn), "Precision": ratio(tp, tp+fp), "Recall": recall,
        "F1": ratio(2*tp, 2*tp+fp+fn),
        "Balanced accuracy": (recall + specificity)/2 if recall is not None and specificity is not None else None,
        "Predicted volume": pred.mean()*volume, "True volume": truth.mean()*volume,
    }
