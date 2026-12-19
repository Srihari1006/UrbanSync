export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required.' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        error: 'Access denied. Insufficient permissions for this resource.',
      });
    }
    next();
  };
}

/**
 * Ensures department users can only access/modify complaints belonging to their department.
 */
export function canAccessDepartmentRecord(user, recordDepartment) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  if (user.role === 'department') {
    return Boolean(user.department && user.department === recordDepartment);
  }
  return false;
}
