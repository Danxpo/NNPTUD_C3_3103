var express = require("express");
var mongoose = require("mongoose");
var router = express.Router();
var path = require("path");

let messageModel = require("../schemas/messages");
let userModel = require("../schemas/users");
let { CheckLogin } = require("../utils/authHandler");
let { validatedResult, CreateMessageValidator } = require("../utils/validator");
let { uploadImage } = require("../utils/uploadHandler");

// =====================================================================
// GET / - Lấy tin nhắn cuối cùng của mỗi cuộc hội thoại
// (mỗi user mà current user đã nhắn tin hoặc user đó nhắn cho current user)
// =====================================================================
router.get("/", CheckLogin, async function (req, res, next) {
  try {
    let currentUserId = String(req.user._id);
    let messages = await messageModel.find({
      $or: [
        { from: req.user._id },
        { to: req.user._id }
      ]
    }).sort({ createdAt: -1 })
      .populate("from", "username email fullName avatarUrl")
      .populate("to", "username email fullName avatarUrl");

    let latestMessages = [];
    let seenUsers = new Set();

    for (let message of messages) {
      let otherUserId = String(message.from._id) === currentUserId
        ? String(message.to._id)
        : String(message.from._id);

      if (seenUsers.has(otherUserId)) {
        continue;
      }

      seenUsers.add(otherUserId);
      latestMessages.push(message);
    }

    res.send(latestMessages);
  } catch (err) {
    res.status(400).send({ message: err.message });
  }
});

// =====================================================================
// GET /:userID - Lấy toàn bộ lịch sử chat giữa current user và userID
// (bao gồm cả 2 chiều: from current→userID và from userID→current)
// =====================================================================
router.get("/:userID", CheckLogin, async function (req, res, next) {
  try {
    let userID = req.params.userID;
    if (!mongoose.Types.ObjectId.isValid(userID)) {
      return res.status(400).send({ message: "userID khong hop le" });
    }

    let getUser = await userModel.findOne({
      _id: userID,
      isDeleted: false
    });

    if (!getUser) {
      return res.status(404).send({ message: "user khong ton tai" });
    }

    let messages = await messageModel.find({
      $or: [
        { from: req.user._id, to: userID },
        { from: userID, to: req.user._id }
      ]
    }).sort({ createdAt: 1 })
      .populate("from", "username email fullName avatarUrl")
      .populate("to", "username email fullName avatarUrl");

    res.send(messages);
  } catch (err) {
    res.status(400).send({ message: err.message });
  }
});

// =====================================================================
// POST / - Gửi tin nhắn
// Hỗ trợ 2 dạng:
//   1. Gửi text: Body JSON với { to, messageContent: { type: "text", text: "nội dung" } }
//   2. Gửi file: Body form-data với field "file" (upload file) + field "to"
//      → tự động set type = "file", text = đường dẫn đến file
// =====================================================================
router.post(
  "/",
  CheckLogin,
  // Middleware multer: cho phép upload 1 file với field name là "file"
  // nếu không có file thì bỏ qua (không báo lỗi)
  function (req, res, next) {
    uploadImage.single("file")(req, res, function (err) {
      // Nếu lỗi không phải "no file" thì mới báo lỗi
      if (err && err.code !== "LIMIT_UNEXPECTED_FILE") {
        return res.status(400).send({ message: err.message });
      }
      next();
    });
  },
  async function (req, res, next) {
    try {
      let { to } = req.body;

      // Validate: to là bắt buộc
      if (!to) {
        return res.status(400).send({ message: "to khong duoc de trong" });
      }
      if (!mongoose.Types.ObjectId.isValid(to)) {
        return res.status(400).send({ message: "to phai la MongoID hop le" });
      }

      // Kiểm tra user nhận tồn tại
      let getUser = await userModel.findOne({
        _id: to,
        isDeleted: false
      });

      if (!getUser) {
        return res.status(404).send({ message: "user khong ton tai" });
      }

      let messageContent;

      if (req.file) {
        // Trường hợp có file đính kèm → type = "file", text = path file
        messageContent = {
          type: "file",
          text: req.file.path.replace(/\\/g, "/") // chuẩn hoá path cho mọi OS
        };
      } else {
        // Trường hợp gửi text thông thường
        let { messageContent: mc } = req.body;

        // Support cả JSON body và form-data field lồng nhau
        if (typeof mc === "string") {
          try { mc = JSON.parse(mc); } catch (e) { mc = null; }
        }

        if (!mc || !mc.type || !mc.text) {
          return res.status(400).send({
            message: "messageContent.type va messageContent.text la bat buoc khi khong gui file"
          });
        }
        if (!["file", "text"].includes(mc.type)) {
          return res.status(400).send({ message: "type chi nhan 'file' hoac 'text'" });
        }

        messageContent = {
          type: mc.type,
          text: mc.text
        };
      }

      let newMessage = new messageModel({
        from: req.user._id,
        to: to,
        messageContent: messageContent
      });

      newMessage = await newMessage.save();
      newMessage = await newMessage.populate("from", "username email fullName avatarUrl");
      newMessage = await newMessage.populate("to", "username email fullName avatarUrl");

      res.send(newMessage);
    } catch (err) {
      res.status(400).send({ message: err.message });
    }
  }
);

module.exports = router;
