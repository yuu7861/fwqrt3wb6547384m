#pragma once
#include <cmath>
#include <algorithm>

struct Vec3 {
    double x = 0, y = 0, z = 0;
    Vec3() = default;
    Vec3(double X, double Y, double Z) : x(X), y(Y), z(Z) {}
    Vec3 operator+(const Vec3& o) const { return { x + o.x, y + o.y, z + o.z }; }
    Vec3 operator-(const Vec3& o) const { return { x - o.x, y - o.y, z - o.z }; }
    Vec3 operator*(double s)      const { return { x * s, y * s, z * s }; }
    double Dot(const Vec3& o)     const { return x * o.x + y * o.y + z * o.z; }
    Vec3 Cross(const Vec3& o) const {
        return { y * o.z - z * o.y, z * o.x - x * o.z, x * o.y - y * o.x };
    }
    double Length() const { return std::sqrt(Dot(*this)); }
    bool Finite() const { return std::isfinite(x) && std::isfinite(y) && std::isfinite(z); }
};

struct Rotator { double pitch = 0, yaw = 0, roll = 0; };

struct Vec2 { float x = 0, y = 0; };

struct ViewMatrix {
    Vec3 right, up, fwd, origin;
    double tanHalfX = 1.0;
    float  w = 0, h = 0;

    static double D2R(double d) { return d * 3.14159265358979323846 / 180.0; }

    void Build(const Vec3& loc, const Rotator& rot, double fovDeg, float width, float height) {
        const double p = D2R(rot.pitch), y = D2R(rot.yaw);
        fwd   = { std::cos(p) * std::cos(y), std::cos(p) * std::sin(y), std::sin(p) };
        right = { std::sin(y), -std::cos(y), 0.0 };
        up    = fwd.Cross(right) * -1.0;
        origin = loc;
        tanHalfX = std::tan(D2R(fovDeg) * 0.5);
        w = width; h = height;
    }

    bool Project(const Vec3& world, Vec2& out) const {
        const Vec3 d = world - origin;
        const double z = d.Dot(fwd);
        if (z < 1.0) return false;
        const double x = d.Dot(right);
        const double y = d.Dot(up);
        const double sx = (w * 0.5) + (x / z) * ((w * 0.5) / tanHalfX);
        const double sy = (h * 0.5) - (y / z) * ((h * 0.5) / tanHalfX);
        if (!std::isfinite(sx) || !std::isfinite(sy)) return false;
        out = { (float)sx, (float)sy };
        return true;
    }
};

inline Vec3 QuatRotate(double qx, double qy, double qz, double qw, const Vec3& v) {
    const Vec3 q{ qx, qy, qz };
    const Vec3 t = q.Cross(v) * 2.0;
    return v + t * qw + q.Cross(t);
}